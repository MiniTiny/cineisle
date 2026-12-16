#include "config.h"
#include "ass_compat.h"
#include "ass_render.h"
ASS_ColorMemory *default_owner(ASS_Renderer*r){return r->color_budget.memory;}
size_t default_live_bytes(ASS_Renderer*r){return r->color_budget.live_limit;}
size_t default_live_blocks(ASS_Renderer*r){return r->color_budget.live_allocation_limit;}
int default_failed(ASS_Renderer*r){return r->color_budget.failed;}

void *default_alloc(ASS_ColorMemory*m,size_t a,size_t n,bool zero){return ass_color_aligned_alloc(m,a,n,zero);}
void default_free(void*p){ass_aligned_free(p);}
