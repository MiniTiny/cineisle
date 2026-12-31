#include "NapiEmbeddedSubtitle.h"
#include <multimedia/player_framework/native_avbuffer.h>
#include <multimedia/player_framework/native_avcodec_base.h>
#include <multimedia/player_framework/native_avdemuxer.h>
#include <multimedia/player_framework/native_avsource.h>
#include <cmath>
#include <cstring>
#include <fcntl.h>
#include <limits>
#include <memory>
#include <new>
#include <sys/stat.h>
#include <unistd.h>

namespace {
constexpr int32_t kMaxSampleBytes = 64 * 1024;
constexpr int kMaxSamplesAfterSeek = 32;
constexpr int64_t kMicrosPerMs = 1000;
constexpr int64_t kMaxExactMicros = 9007199254740991LL;

template <auto Destroy> struct Release {
    template <typename T> void operator()(T *value) const { Destroy(value); }
};
using Format = std::unique_ptr<OH_AVFormat, Release<OH_AVFormat_Destroy>>;
using Source = std::unique_ptr<OH_AVSource, Release<OH_AVSource_Destroy>>;
using Demuxer = std::unique_ptr<OH_AVDemuxer, Release<OH_AVDemuxer_Destroy>>;
using Buffer = std::unique_ptr<OH_AVBuffer, Release<OH_AVBuffer_Destroy>>;

struct Lookup {
    int fd = -1;
    uint32_t index = 0;
    int64_t positionMs = 0;
    int64_t startUs = 0;
    int64_t endUs = 0;
    uint8_t bytes[kMaxSampleBytes];
    size_t length = 0;
    napi_deferred deferred = nullptr;
    napi_async_work task = nullptr;
    ~Lookup() { if (fd >= 0) { close(fd); } }
};

bool SubRipTrack(OH_AVSource *source, uint32_t index)
{
    Format track(OH_AVSource_GetTrackFormat(source, index));
    int32_t type = -1;
    const char *mime = nullptr;
    return track && OH_AVFormat_GetIntValue(track.get(), OH_MD_KEY_TRACK_TYPE, &type) &&
        type == MEDIA_TYPE_SUBTITLE && OH_AVFormat_GetStringValue(track.get(), OH_MD_KEY_CODEC_MIME, &mime) &&
        mime && std::strcmp(mime, "application/x-subrip") == 0;
}

void ReadSample(napi_env, void *data)
{
    auto &request = *static_cast<Lookup *>(data);
    struct stat file {};
    if (fstat(request.fd, &file) != 0 || !S_ISREG(file.st_mode) || file.st_size <= 0) { return; }
    Source source(OH_AVSource_CreateWithFD(request.fd, 0, file.st_size));
    if (!source || !SubRipTrack(source.get(), request.index)) { return; }
    Demuxer demuxer(OH_AVDemuxer_CreateWithSource(source.get()));
    if (!demuxer || OH_AVDemuxer_SelectTrackByID(demuxer.get(), request.index) != AV_ERR_OK ||
        OH_AVDemuxer_SeekToTime(demuxer.get(), request.positionMs, SEEK_MODE_PREVIOUS_SYNC) != AV_ERR_OK) { return; }

    const int64_t positionUs = request.positionMs * kMicrosPerMs;
    for (int i = 0; i < kMaxSamplesAfterSeek; ++i) {
        // Each packet needs its own duration. Never inherit metadata from a previous read.
        Buffer buffer(OH_AVBuffer_Create(kMaxSampleBytes));
        OH_AVCodecBufferAttr attr {};
        if (!buffer || OH_AVDemuxer_ReadSampleBuffer(demuxer.get(), request.index, buffer.get()) != AV_ERR_OK ||
            OH_AVBuffer_GetBufferAttr(buffer.get(), &attr) != AV_ERR_OK ||
            (attr.flags & (AVCODEC_BUFFER_FLAGS_EOS | AVCODEC_BUFFER_FLAGS_INCOMPLETE_FRAME)) ||
            attr.pts < 0 || attr.pts > positionUs || attr.offset < 0 || attr.size <= 0 ||
            attr.size > kMaxSampleBytes || static_cast<int64_t>(attr.offset) + attr.size > OH_AVBuffer_GetCapacity(buffer.get())) { return; }
        Format parameters(OH_AVBuffer_GetParameter(buffer.get()));
        int64_t durationUs = 0;
        if (!parameters || !OH_AVFormat_GetLongValue(parameters.get(), OH_MD_KEY_BUFFER_DURATION, &durationUs) ||
            durationUs <= 0 || durationUs > kMaxExactMicros - attr.pts) { return; }
        if (attr.pts + durationUs <= positionUs) { continue; }
        const uint8_t *address = OH_AVBuffer_GetAddr(buffer.get());
        if (!address) { return; }
        request.startUs = attr.pts;
        request.endUs = attr.pts + durationUs;
        request.length = static_cast<size_t>(attr.size);
        std::memcpy(request.bytes, address + attr.offset, request.length);
        return;
    }
}

bool SetTime(napi_env env, napi_value result, const char *name, int64_t micros)
{
    napi_value value = nullptr;
    return napi_create_double(env, double(micros) / kMicrosPerMs, &value) == napi_ok &&
        napi_set_named_property(env, result, name, value) == napi_ok;
}

void Complete(napi_env env, napi_status status, void *data)
{
    std::unique_ptr<Lookup> request(static_cast<Lookup *>(data));
    napi_value result = nullptr, buffer = nullptr;
    void *bytes = nullptr;
    if (status == napi_ok && request->length && napi_create_object(env, &result) == napi_ok &&
        SetTime(env, result, "startMs", request->startUs) && SetTime(env, result, "endMs", request->endUs) &&
        napi_create_arraybuffer(env, request->length, &bytes, &buffer) == napi_ok && bytes &&
        napi_set_named_property(env, result, "bytes", buffer) == napi_ok) {
        std::memcpy(bytes, request->bytes, request->length);
    } else {
        napi_get_undefined(env, &result);
    }
    napi_resolve_deferred(env, request->deferred, result);
    napi_delete_async_work(env, request->task);
}

bool Integer(napi_env env, napi_value value, double max, double &number)
{
    return napi_get_value_double(env, value, &number) == napi_ok && std::isfinite(number) &&
        number >= 0 && number <= max && std::floor(number) == number;
}
}

napi_value ReadEmbeddedSubtitle(napi_env env, napi_callback_info info)
{
    size_t count = 4;
    napi_value args[4] {}, name = nullptr, promise = nullptr;
    double fd = 0, index = 0, positionMs = 0;
    if (napi_get_cb_info(env, info, &count, args, nullptr, nullptr) != napi_ok || count != 3 ||
        !Integer(env, args[0], std::numeric_limits<int>::max(), fd) ||
        !Integer(env, args[1], std::numeric_limits<int32_t>::max(), index) ||
        !Integer(env, args[2], kMaxExactMicros / kMicrosPerMs, positionMs)) {
        napi_throw_type_error(env, nullptr, "subtitle_sample_invalid");
        return nullptr;
    }
    std::unique_ptr<Lookup> request(new (std::nothrow) Lookup);
    // Duplicate while the playback owner still holds its descriptor. Never reopen a replaced path.
    if (!request || (request->fd = fcntl(static_cast<int>(fd), F_DUPFD_CLOEXEC, 0)) < 0 ||
        napi_create_string_utf8(env, "ReadEmbeddedSubtitle", NAPI_AUTO_LENGTH, &name) != napi_ok ||
        napi_create_promise(env, &request->deferred, &promise) != napi_ok) {
        napi_throw_error(env, nullptr, "subtitle_sample_unavailable");
        return nullptr;
    }
    request->index = static_cast<uint32_t>(index);
    request->positionMs = static_cast<int64_t>(positionMs);
    if (napi_create_async_work(env, nullptr, name, ReadSample, Complete, request.get(), &request->task) != napi_ok ||
        napi_queue_async_work(env, request->task) != napi_ok) {
        if (request->task) { napi_delete_async_work(env, request->task); }
        napi_value none = nullptr;
        napi_get_undefined(env, &none);
        napi_resolve_deferred(env, request->deferred, none);
        return promise;
    }
    request.release();
    return promise;
}
