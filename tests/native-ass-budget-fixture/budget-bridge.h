#include <stddef.h>
#include <stdbool.h>
#include <ft2build.h>
#include FT_FREETYPE_H
void ass_frame_ref(ASS_Image *images);
void ass_frame_unref(ASS_Image *images);
void arithmetic(void);
void allocator(bool negative);
void budget_clear(ASS_Renderer *r);
void budget_limit(ASS_Renderer *r,size_t limit);
size_t budget_bytes(ASS_Renderer *r);
size_t budget_max(ASS_Renderer *r);
bool budget_active(ASS_Renderer *r);
bool budget_failed(ASS_Renderer *r);
FT_Library budget_freetype(ASS_Renderer *r);
void budget_resource_limit(ASS_Renderer *r,int kind,size_t limit);
size_t budget_resource_bytes(ASS_Renderer *r,int kind);
bool budget_in_frame(ASS_Renderer *r);
#include "ass_color_memory.h"
ASS_ColorMemory *budget_memory(ASS_Renderer *r);
size_t budget_live_limit(ASS_Renderer *r);
size_t budget_live_blocks(ASS_Renderer *r);
size_t owned_color_images(ASS_Image *images);
size_t owned_image_buffers(ASS_Image *images);
void memory_allocators(void);

void budget_work_limit(ASS_Renderer *,int,size_t);
size_t budget_work_used(ASS_Renderer *,int);
void work_primitives(void);
