cmake_minimum_required(VERSION 3.16)
project(cineisle_ass LANGUAGES C CXX)
set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_POSITION_INDEPENDENT_CODE ON)

set(CINEISLE_ASS_DEPS "" CACHE PATH "Prepared and verified native ASS dependency prefix")
if(NOT CINEISLE_ASS_DEPS)
    get_filename_component(project_root "${CMAKE_CURRENT_SOURCE_DIR}/../../../.." ABSOLUTE)
    if(EXISTS "${project_root}/.local/native-ass/active-prefix.txt")
        set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
            "${project_root}/.local/native-ass/active-prefix.txt")
        file(READ "${project_root}/.local/native-ass/active-prefix.txt" CINEISLE_ASS_DEPS)
        string(STRIP "${CINEISLE_ASS_DEPS}" CINEISLE_ASS_DEPS)
    endif()
endif()
foreach(ass_library ass harfbuzz freetype fribidi fontconfig expat png16 z)
    if(NOT EXISTS "${CINEISLE_ASS_DEPS}/lib/lib${ass_library}.a")
        message(FATAL_ERROR "CINEISLE_ASS_DEPS must point to a prepared native dependency prefix")
    endif()
endforeach()
if(NOT EXISTS "${CINEISLE_ASS_DEPS}/include/ass/ass.h")
    message(FATAL_ERROR "The native ASS dependency headers are missing")
endif()

add_library(cineisle_ass SHARED ass/AssRenderer.cpp ass/NapiAssRenderer.cpp caption/NapiCaptionRenderer.cpp
    caption/NapiEmbeddedSubtitle.cpp)
target_include_directories(cineisle_ass PRIVATE "${CINEISLE_ASS_DEPS}/include")
target_compile_options(cineisle_ass PRIVATE -Wall -Wextra)
# Keep bundled font/PNG/zlib symbols private to the N-API bridge.
target_link_options(cineisle_ass PRIVATE "-Wl,--exclude-libs,ALL")
target_link_libraries(cineisle_ass PRIVATE
    "${CINEISLE_ASS_DEPS}/lib/libass.a"
    "${CINEISLE_ASS_DEPS}/lib/libharfbuzz.a"
    "${CINEISLE_ASS_DEPS}/lib/libfontconfig.a"
    "${CINEISLE_ASS_DEPS}/lib/libfreetype.a"
    "${CINEISLE_ASS_DEPS}/lib/libfribidi.a"
    "${CINEISLE_ASS_DEPS}/lib/libexpat.a"
    "${CINEISLE_ASS_DEPS}/lib/libpng16.a"
    "${CINEISLE_ASS_DEPS}/lib/libz.a"
    ace_napi.z native_drawing native_media_avdemuxer native_media_avsource native_media_codecbase native_media_core m)

# This API12-safe shim resolves the optional API15+ backend only after explicit capability checks.
# Do not link libmpv here: startup on API12 must not resolve its newer platform imports.
add_library(cineisle_mpv SHARED mpv/NapiMpv.cpp)
target_include_directories(cineisle_mpv PRIVATE mpv/include)
target_compile_options(cineisle_mpv PRIVATE -Wall -Wextra)
target_link_libraries(cineisle_mpv PRIVATE ace_napi.z dl)
