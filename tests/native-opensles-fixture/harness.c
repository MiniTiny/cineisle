#include <assert.h>
#include <errno.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include "ao_opensles_ohos.c"

static char ids[3];
const SLInterfaceID SL_IID_ENGINE = (SLInterfaceID)&ids[0];
const SLInterfaceID SL_IID_PLAY = (SLInterfaceID)&ids[1];
const SLInterfaceID SL_IID_OH_BUFFERQUEUE = (SLInterfaceID)&ids[2];
struct object { const struct SLObjectItf_ *table; int kind; };
static struct object objects[3];
static const struct SLEngineItf_ *engine;
static const struct SLPlayItf_ *play;
static const struct SLOHBufferQueueItf_ *queue;
static SlOHBufferQueueCallback callback;
static void *context;
static struct ao current;
static int op, fail_at, created, destroyed, mutex_live, mutex_failed;
static int interrupts, reads, enqueues, clears, play_state, fail_play, fail_clear, fail_get, fail_enqueue, null_buffer;
static unsigned capacity;
static unsigned char buffer[1024 * 1024 + 8];
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t condition = PTHREAD_COND_INITIALIZER;
static int blocked_read, read_entered, release_read, operation_finished;

void mock_error(struct ao *ao, const char *format, ...) { assert(ao == &current && format); }
static SLresult step(void) { return ++op == fail_at ? SL_RESULT_RESOURCE_ERROR : SL_RESULT_SUCCESS; }
int mock_mutex_init(mp_mutex *m) { if (mutex_failed) return EAGAIN; ++mutex_live; return pthread_mutex_init(m, NULL); }
void mock_mutex_destroy(mp_mutex *m) { assert(mutex_live == 1); --mutex_live; assert(pthread_mutex_destroy(m) == 0); }
void mp_chmap_from_channels(struct mp_chmap *m, int n) { m->num = n; }
void ao_request_audio_interrupt(struct ao *ao, unsigned kind, bool forced) { assert(ao == &current && kind == 2 && forced); ++interrupts; }
void ao_read_data(struct ao *ao, void **data, int frames, int64_t time, void *unused, bool pad, bool blocking) {
    assert(ao == &current && unused == NULL && pad && blocking && frames > 0);
    assert(time == 1000000000LL + (int64_t)frames * 1000000000LL / 48000);
    ++reads;
    pthread_mutex_lock(&gate);
    if (blocked_read) { read_entered = 1; pthread_cond_broadcast(&condition); while (!release_read) pthread_cond_wait(&condition, &gate); }
    pthread_mutex_unlock(&gate);
    memset(*data, 0x5a, (size_t)frames * 4);
}
static void outside_lock(void) {
    if (!mutex_live) return;
    struct priv *p = current.priv;
    assert(pthread_mutex_trylock(&p->buffer_lock) == 0);
    pthread_mutex_unlock(&p->buffer_lock);
}
static SLresult realize(SLObjectItf self, SLboolean async) { (void)self; assert(!async); return step(); }
static void destroy(SLObjectItf self) {
    outside_lock(); struct object *obj = (struct object *)self;
    int mask = 1 << obj->kind; assert((created & mask) && !(destroyed & mask)); destroyed |= mask;
    if (obj->kind == 2 && callback) { int before = reads; callback(&queue, context, 1920); assert(reads == before); }
}
static SLresult get_interface(SLObjectItf self, const SLInterfaceID id, void *out) {
    SLresult r = step(); if (r) return r;
    int kind = ((struct object *)self)->kind;
    if (kind == 0 && id == SL_IID_ENGINE) *(SLEngineItf *)out = &engine;
    else if (kind == 2 && id == SL_IID_PLAY) *(SLPlayItf *)out = &play;
    else if (kind == 2 && id == SL_IID_OH_BUFFERQUEUE) *(SLOHBufferQueueItf *)out = &queue;
    else assert(0);
    return 0;
}
static const struct SLObjectItf_ object_table = {.Realize=realize, .GetInterface=get_interface, .Destroy=destroy};
SLresult slCreateEngine(SLObjectItf *out, SLuint32 n, const SLEngineOption *options, SLuint32 count, const SLInterfaceID *interfaces, const SLboolean *required) {
    assert(n == 0 && !options && count == 0 && !interfaces && !required);
    SLresult r=step(); if(r) return r; objects[0]=(struct object){&object_table,0}; *out=(SLObjectItf)&objects[0]; created|=1; return 0;
}
static SLresult create_mix(SLEngineItf self, SLObjectItf *out, SLuint32 n, const SLInterfaceID *ids_, const SLboolean *req) {
    (void)self; assert(!n && !ids_ && !req); SLresult r=step(); if(r)return r; objects[1]=(struct object){&object_table,1};*out=(SLObjectItf)&objects[1];created|=2;return 0;
}
static SLresult create_player(SLEngineItf self, SLObjectItf *out, SLDataSource *source, SLDataSink *sink, SLuint32 n, const SLInterfaceID *ids_, const SLboolean *req) {
    (void)self; assert(!n && !ids_ && !req); SLDataFormat_PCM *pcm=source->pFormat;
    assert(pcm->formatType==SL_DATAFORMAT_PCM && pcm->numChannels==2 && pcm->samplesPerSec==48000000);
    assert(pcm->bitsPerSample==16 && pcm->containerSize==16 && pcm->endianness==SL_BYTEORDER_LITTLEENDIAN);
    assert(((SLDataLocator_BufferQueue *)source->pLocator)->numBuffers==2);
    assert(((SLDataLocator_OutputMix *)sink->pLocator)->outputMix==(SLObjectItf)&objects[1]);
    SLresult r=step();if(r)return r;objects[2]=(struct object){&object_table,2};*out=(SLObjectItf)&objects[2];created|=4;return 0;
}
static SLresult set_state(SLPlayItf self, SLuint32 state) { (void)self; outside_lock();if(fail_play)return SL_RESULT_RESOURCE_ERROR;play_state=(int)state;return 0; }
static SLresult get_buffer(SLOHBufferQueueItf self, SLuint8 **out, SLuint32 *size) { (void)self;if(fail_get)return SL_RESULT_RESOURCE_ERROR;*out=null_buffer?NULL:buffer;*size=capacity;return 0; }
static SLresult enqueue(SLOHBufferQueueItf self, const void *data, SLuint32 size) { (void)self; assert(data==buffer && size>0 && size<=capacity);++enqueues;return fail_enqueue?SL_RESULT_RESOURCE_ERROR:0; }
static SLresult clear(SLOHBufferQueueItf self) { (void)self;outside_lock();++clears;int before=reads;callback(&queue,context,1920);assert(reads==before);return fail_clear?SL_RESULT_RESOURCE_ERROR:0; }
static SLresult register_callback(SLOHBufferQueueItf self, SlOHBufferQueueCallback cb, void *ctx) { (void)self;SLresult r=step();if(r)return r;callback=cb;context=ctx;return 0; }
static const struct SLEngineItf_ engine_table={.CreateOutputMix=create_mix,.CreateAudioPlayer=create_player};
static const struct SLPlayItf_ play_table={.SetPlayState=set_state};
static const struct SLOHBufferQueueItf_ queue_table={.GetBuffer=get_buffer,.Enqueue=enqueue,.Clear=clear,.RegisterCallback=register_callback};
static void setup(void) {
    op=fail_at=created=destroyed=mutex_live=mutex_failed=interrupts=reads=enqueues=clears=play_state=fail_play=fail_clear=fail_get=fail_enqueue=null_buffer=0;
    blocked_read=read_entered=release_read=operation_finished=0;capacity=1920;callback=NULL;context=NULL;
    engine=&engine_table;play=&play_table;queue=&queue_table;
    current=(struct ao){.priv=calloc(1,audio_out_opensles.priv_size),.format=99,.samplerate=48000,.sstride=4,.channels={6}};assert(current.priv);
}
static void finish(void) { audio_out_opensles.uninit(&current);audio_out_opensles.uninit(&current);assert(created==destroyed && mutex_live==0);free(current.priv); }
static void good(void) { assert(audio_out_opensles.init(&current)==0);assert(current.format==16 && current.channels.num==2);assert(op==10 && reads==0); }
static void *callback_thread(void *unused) { (void)unused;callback(&queue,context,1920);return NULL; }
static void *reset_thread(void *close) { if(close)audio_out_opensles.uninit(&current);else audio_out_opensles.reset(&current);pthread_mutex_lock(&gate);operation_finished=1;pthread_mutex_unlock(&gate);return NULL; }
int main(int argc, char **argv) {
    assert(argc==2);const char *name=argv[1];
    if(!strcmp(name,"init-failures")) {
        for(int i=1;i<=10;++i){setup();fail_at=i;assert(audio_out_opensles.init(&current)==-1);finish();}
        setup();mutex_failed=1;assert(audio_out_opensles.init(&current)==-1 && op==0);finish();
    } else if(!strcmp(name,"lifecycle")) {
        setup();good();audio_out_opensles.start(&current);assert(play_state==3);callback(&queue,context,1920);assert(reads==1 && enqueues==1 && buffer[1919]==0x5a);
        assert(audio_out_opensles.set_pause(&current,true) && play_state==2);audio_out_opensles.reset(&current);assert(clears==1 && reads==1);audio_out_opensles.start(&current);callback(&queue,context,0);assert(reads==2 && enqueues==2);finish();assert(!interrupts);
    } else if(!strcmp(name,"buffers")) {
        for(int i=0;i<6;++i){setup();good();unsigned request=1920;if(i==0)capacity=0;if(i==1)capacity=1024*1024+4;if(i==2)request=1924;if(i==3)request=1919;if(i==4)null_buffer=1;if(i==5)fail_get=1;callback(&queue,context,request);callback(&queue,context,request);assert(interrupts==1 && reads==0 && enqueues==0);finish();}
        setup();good();capacity=1024*1024;callback(&queue,context,capacity);assert(reads==1 && enqueues==1 && !interrupts);finish();
    } else if(!strcmp(name,"platform-errors")) {
        setup();good();fail_enqueue=1;callback(&queue,context,1920);callback(&queue,context,1920);assert(interrupts==1 && reads==1 && enqueues==1);finish();
        setup();good();fail_play=1;assert(!audio_out_opensles.set_pause(&current,false));audio_out_opensles.start(&current);assert(interrupts==1);finish();
        setup();good();fail_clear=1;audio_out_opensles.reset(&current);assert(interrupts==1);finish();
    } else {
        assert(!strcmp(name,"overlap-reset")||!strcmp(name,"overlap-close"));setup();good();blocked_read=1;pthread_t cb,action;assert(!pthread_create(&cb,NULL,callback_thread,NULL));pthread_mutex_lock(&gate);while(!read_entered)pthread_cond_wait(&condition,&gate);pthread_mutex_unlock(&gate);assert(!pthread_create(&action,NULL,reset_thread,!strcmp(name,"overlap-close")?(void *)1:NULL));
        struct timespec delay={0,20000000};nanosleep(&delay,NULL);pthread_mutex_lock(&gate);assert(!operation_finished);release_read=1;pthread_cond_broadcast(&condition);pthread_mutex_unlock(&gate);assert(!pthread_join(cb,NULL));assert(!pthread_join(action,NULL));assert(operation_finished && reads==1 && enqueues==1);finish();
    }
    printf("passed %s\n",name);return 0;
}
