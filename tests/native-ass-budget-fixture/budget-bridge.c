#include "config.h"
#include "ass_compat.h"
#include "ass_render.h"
#include "budget-bridge.h"
#include <stdio.h>
#include <string.h>
extern size_t allocator_calls;
void check(int ok,const char *label);
void budget_clear(ASS_Renderer *r) {ass_cache_empty(r->cache.composite_cache);ass_cache_empty(r->cache.bitmap_cache);ass_cache_empty(r->cache.outline_cache);ass_cache_empty(r->cache.metrics_cache);ass_cache_empty(r->cache.face_size_metrics_cache);}
void budget_limit(ASS_Renderer *r,size_t limit) {r->color_budget.allocation_limit=limit;}
size_t budget_bytes(ASS_Renderer *r) {return r->color_budget.allocation_bytes;}
size_t budget_max(ASS_Renderer *r) {return r->color_budget.allocation_limit;}
bool budget_active(ASS_Renderer *r) {return r->color_budget.active;}
bool budget_failed(ASS_Renderer *r) {return r->color_budget.failed;}
FT_Library budget_freetype(ASS_Renderer *r) {return r->ftlibrary;}
void budget_resource_limit(ASS_Renderer *r,int kind,size_t limit) {
    switch(kind){case 0:r->color_budget.encoded_limit=limit;break;case 1:r->color_budget.decode_allocation_limit=limit;break;case 2:r->color_budget.decoded_pixel_limit=limit;break;}
}
size_t budget_resource_bytes(ASS_Renderer *r,int kind) {
    switch(kind){case 0:return r->color_budget.encoded_bytes;case 1:return r->color_budget.decode_allocation_bytes;case 2:return r->color_budget.decoded_pixels;default:return 0;}
}
bool budget_in_frame(ASS_Renderer *r){return r->color_budget.in_frame;}
ASS_ColorMemory *budget_memory(ASS_Renderer *r){return r->color_budget.memory;}
size_t budget_live_limit(ASS_Renderer *r){return r->color_budget.live_limit;}
size_t budget_live_blocks(ASS_Renderer *r){return r->color_budget.live_allocation_limit;}
size_t owned_color_images(ASS_Image *images){size_t n=0;for(;images;images=images->next){ASS_ImagePriv*p=(ASS_ImagePriv*)images;if(images->pixel_format==ASS_PIXEL_RGBA8&&p->buffer&&ass_color_allocation_owner(p->buffer))n++;}return n;}
size_t owned_image_buffers(ASS_Image *images){size_t n=0;for(;images;images=images->next){ASS_ImagePriv*p=(ASS_ImagePriv*)images;if(p->buffer&&ass_color_allocation_owner(p->buffer))n++;}return n;}
void arithmetic(void) {
    ASS_ColorBudget b;ass_color_budget_init(&b);
    check(b.allocation_limit==134217728,"independent 128 MiB default");
    ass_color_budget_begin(&b);bool outer=ass_color_budget_enter(&b);
    check(!outer,"initial scope inactive");check(ass_color_budget_charge(&b,134217727),"N-1 accepted");
    check(ass_color_budget_charge(&b,1),"N accepted");check(!ass_color_budget_charge(&b,1),"N+1 denied");
    check(b.allocation_bytes==134217728&&b.failed,"failed request not counted");
    check(!ass_color_budget_charge(&b,0),"failed frame sticky");
    ass_color_budget_leave(&b,outer);check(ass_color_budget_charge(&b,SIZE_MAX),"inactive path unchanged");
    ass_color_budget_begin(&b);check(!b.failed&&!b.active&&!b.allocation_bytes,"next frame resets");
    ass_color_budget_enter(&b);check(!ass_color_budget_charge(&b,SIZE_MAX),"overflow-size request denied");
    ASS_ColorBudget other;ass_color_budget_init(&other);check(!other.failed&&!other.allocation_bytes,"independent instance");
}
void allocator(bool negative) {
    BitmapEngine e=ass_bitmap_engine_init(0);ASS_ColorBudget b;ass_color_budget_init(&b);e.color_budget=&b;
    Bitmap m={0};const size_t n=2*((size_t)1<<e.align_order);
    b.allocation_limit=n-1;ass_color_budget_begin(&b);ass_color_budget_enter(&b);
    size_t calls=allocator_calls;
    bool accepted=ass_alloc_bitmap(&e,&m,1,1,true);
    if (negative) {
        printf("{\"oldAccepted\":%s,\"backingAllocations\":%zu,\"bytes\":%zu}\n",accepted?"true":"false",allocator_calls-calls,n);
        if(accepted)ass_free_bitmap(&m);
        check(!accepted,"old allocator must fail new quota contract");return;
    }
    check(!accepted&&!m.buffer&&allocator_calls==calls&&b.failed,"N-1 denied before backing allocation");
    b.allocation_limit=n;ass_color_budget_begin(&b);ass_color_budget_enter(&b);
    check(ass_alloc_bitmap(&e,&m,1,1,true)&&m.buffer,"exact actual allocation accepted");
    check(b.allocation_bytes==n&&allocator_calls==calls+1,"exact aligned traffic counted");
    ass_free_bitmap(&m);memset(&m,0,sizeof(m));
    check(!ass_alloc_bitmap(&e,&m,1,1,true)&&!m.buffer,"free does not refund frame traffic");
    b.allocation_limit=n+1;ass_color_budget_begin(&b);ass_color_budget_enter(&b);
    check(ass_alloc_bitmap(&e,&m,1,1,true),"N+1 allowance accepted");ass_free_bitmap(&m);memset(&m,0,sizeof(m));
    b.allocation_limit=0;ass_color_budget_begin(&b);
    check(ass_alloc_bitmap(&e,&m,32,32,true)&&b.allocation_bytes==0,"plain masks bypass optional color budget");
    ass_color_budget_enter(&b);calls=allocator_calls;
    check(!ass_synth_blur_checked(&e,&m,1,0,0)&&allocator_calls==calls,"box scratch denied before allocation");
    ass_color_budget_begin(&b);ass_color_budget_enter(&b);calls=allocator_calls;
    check(!ass_gaussian_blur_bounded(&e,&m,4,4)&&allocator_calls==calls,"gaussian scratch denied before allocation");
    ass_free_bitmap(&m);
    ass_color_memory_unref(b.memory);
}

extern size_t color_backing_calls;
extern bool deny_color_backing;
void memory_allocators(void)
{
    for(int delta=-1;delta<=1;delta++) {
        ASS_ColorMemory*m=ass_color_memory_create(119+delta,2);size_t calls=color_backing_calls;
        void*p=ass_color_aligned_alloc(m,32,64,true);
        if(delta<0)check(!p&&color_backing_calls==calls&&!ass_color_memory_bytes(m),"live N-1 denied before backing malloc/calloc");
        else {check(p&&color_backing_calls==calls+1&&ass_color_memory_bytes(m)==119,"live N and plus-one reserve full physical block");check(!((uintptr_t)p&31),"tracked pixel alignment retained");ass_aligned_free(p);}
        check(!ass_color_memory_bytes(m)&&!ass_color_memory_allocations(m)&&ass_color_memory_references(m)==1,"native tagged free returns all reservations");ass_color_memory_unref(m);
    }
    ASS_ColorMemory*m=ass_color_memory_create(119,1);deny_color_backing=true;
    check(!ass_color_aligned_alloc(m,32,64,false),"native backing failure injected after reservation");
    check(!ass_color_memory_bytes(m)&&!ass_color_memory_allocations(m)&&ass_color_memory_references(m)==1,"backing failure rolls back bytes,count and owner ref");
    void*p=ass_color_aligned_alloc(m,32,64,false);check(p!=NULL,"native backing failure recovers");ass_aligned_free(p);ass_color_memory_unref(m);
}

extern size_t raw_malloc_calls, raw_calloc_calls, raw_realloc_calls;
static BeBlurFunc *actual_box_blur;
static unsigned box_blur_calls;
static void observed_box_blur(uint8_t *buf, ptrdiff_t stride, size_t w, size_t h, uint16_t *tmp)
{
    box_blur_calls++;
    actual_box_blur(buf,stride,w,h,tmp);
}
void budget_work_limit(ASS_Renderer *r,int kind,size_t value)
{
    if(kind==0)r->color_budget.geometry_limit=value;
    else if(kind==1)r->color_budget.work_limit=value;
    else r->color_budget.image_limit=value;
}
size_t budget_work_used(ASS_Renderer *r,int kind)
{
    return kind==0?r->color_budget.geometry_bytes:kind==1?r->color_budget.work_units:r->color_budget.images;
}
void work_primitives(void)
{
    ASS_ColorBudget b;ass_color_budget_init(&b);ASS_Outline outline={0};
    for(int delta=-1;delta<=1;delta++) {
        b.geometry_limit=36+delta;ass_color_budget_begin(&b);ass_color_budget_enter(&b);
        size_t calls=raw_malloc_calls;
        bool ok=ass_outline_alloc_budgeted(&outline,4,4,&b);
        if(delta<0)check(!ok&&!outline.points&&!outline.segments&&raw_malloc_calls==calls,"geometry N-1 refused before either backing malloc");
        else {
            check(ok&&raw_malloc_calls==calls+2&&b.geometry_bytes==36,"geometry N and N+1 allocate exact requested arrays");
            ass_outline_free(&outline);calls=raw_malloc_calls;
            check(!ass_outline_alloc_budgeted(&outline,4,4,&b)&&raw_malloc_calls==calls,"free does not refund geometry traffic");
        }
    }
    b.geometry_limit=0;ass_color_budget_begin(&b);
    check(ass_outline_alloc_budgeted(&outline,4,4,&b)&&!b.geometry_bytes,"ordinary outline ignores optional geometry quota");
    ass_outline_add_rect(&outline,0,0,128,128);
    BitmapEngine e=ass_bitmap_engine_init(0);e.color_budget=&b;RasterizerData rst={0};
    check(ass_rasterizer_init(&e,&rst,16),"real rasterizer init for quota tests");
    b.geometry_limit=2559;ass_color_budget_begin(&b);ass_color_budget_enter(&b);size_t calls=raw_realloc_calls;
    check(!ass_rasterizer_set_outline(&rst,&outline,false)&&raw_realloc_calls==calls&&!rst.capacity[0],"raster segment expansion denied before realloc at exact 2560-byte request");
    b.geometry_limit=2560;ass_color_budget_begin(&b);ass_color_budget_enter(&b);
    check(ass_rasterizer_set_outline(&rst,&outline,false)&&raw_realloc_calls==calls+1&&b.geometry_bytes==2560,"raster segment exact reservation executes realloc");
    b.work_limit=0;ass_color_budget_begin(&b);ass_color_budget_enter(&b);calls=raw_realloc_calls;
    check(!ass_rasterizer_set_outline(&rst,&outline,false)&&raw_realloc_calls==calls,"cached raster segment storage still requires work allowance");
    ass_color_budget_begin(&b);check(ass_rasterizer_set_outline(&rst,&outline,false)&&!b.work_units,"ordinary MASK raster setup unaffected by zero work allowance");
    ass_rasterizer_done(&rst);ass_outline_free(&outline);

    ass_color_budget_init(&b);ass_color_budget_begin(&b);Bitmap mask={0};
    check(ass_alloc_bitmap(&e,&mask,32,32,true),"plain filter mask setup");
    actual_box_blur=e.be_blur;e.be_blur=observed_box_blur;
    for(int delta=-1;delta<=1;delta++) {
        memset(mask.buffer,128,mask.stride*mask.h);b.work_limit=5120+delta;
        ass_color_budget_begin(&b);ass_color_budget_enter(&b);box_blur_calls=0;calls=allocator_calls;
        bool ok=ass_synth_blur_checked(&e,&mask,3,0,0);
        if(delta<0)check(!ok&&box_blur_calls==0&&allocator_calls==calls,"three box passes plus pre/post deny N-1 before scratch or callback");
        else check(ok&&box_blur_calls==3&&b.work_units==5120,"box work N and N+1 retain all original passes");
    }
    b.work_limit=0;ass_color_budget_begin(&b);ass_color_budget_enter(&b);calls=allocator_calls;
    check(!ass_gaussian_blur_bounded(&e,&mask,4,4)&&allocator_calls==calls,"Gaussian work refusal precedes workspace allocation");
    ass_color_budget_begin(&b);box_blur_calls=0;
    check(ass_synth_blur_checked(&e,&mask,3,0,0)&&box_blur_calls==3&&!b.work_units,"ordinary MASK box blur preserves original passes at zero color limit");
    ass_free_bitmap(&mask);ass_color_memory_unref(b.memory);
}
