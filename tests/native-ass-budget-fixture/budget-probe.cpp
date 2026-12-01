extern "C" {
#include <ass/ass.h>
#include "budget-bridge.h"
}
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>
#include <cstdint>
#include <cstdarg>
#include <algorithm>
#include "live-public.h"

static size_t checks;
static std::vector<FT_Face> loaded_faces;
static size_t ft_loads;
extern "C" FT_Error __real_FT_Load_Glyph(FT_Face,FT_UInt,FT_Int32);
extern "C" FT_Error __wrap_FT_Load_Glyph(FT_Face face,FT_UInt glyph,FT_Int32 flags) {
    if(std::find(loaded_faces.begin(),loaded_faces.end(),face)==loaded_faces.end())loaded_faces.push_back(face);
    ft_loads++;return __real_FT_Load_Glyph(face,glyph,flags);
}
extern "C" FT_Error __real_FT_Done_Face(FT_Face);
extern "C" FT_Error __wrap_FT_Done_Face(FT_Face face) {
    loaded_faces.erase(std::remove(loaded_faces.begin(),loaded_faces.end(),face),loaded_faces.end());
    return __real_FT_Done_Face(face);
}
extern "C" FT_Error __real_FT_Done_FreeType(FT_Library);
extern "C" FT_Error __wrap_FT_Done_FreeType(FT_Library library) {
    loaded_faces.erase(std::remove_if(loaded_faces.begin(),loaded_faces.end(),[&](FT_Face f){return f->glyph->library==library;}),loaded_faces.end());
    return __real_FT_Done_FreeType(library);
}
static size_t retained_slots() {
    size_t n=0;for(auto face:loaded_faces)if(face->glyph->bitmap.pixel_mode==FT_PIXEL_MODE_BGRA&&face->glyph->bitmap.buffer)n++;
    return n;
}
extern "C" { size_t allocator_calls, allocation_bytes; }
extern "C" { size_t color_backing_calls; bool deny_color_backing; }
extern "C" { size_t raw_malloc_calls, raw_calloc_calls, raw_realloc_calls; }
static bool inside_color_allocate;
static void *watched_owner;
static size_t owner_frees;
extern "C" void *__real_malloc(size_t);
extern "C" void *__real_calloc(size_t,size_t);
extern "C" void __real_free(void*);
extern "C" void *__wrap_malloc(size_t bytes) {
    raw_malloc_calls++;
    if(inside_color_allocate){color_backing_calls++;if(deny_color_backing){deny_color_backing=false;return nullptr;}}
    return __real_malloc(bytes);
}
extern "C" void *__wrap_calloc(size_t count,size_t bytes) {
    raw_calloc_calls++;
    if(inside_color_allocate){color_backing_calls++;if(deny_color_backing){deny_color_backing=false;return nullptr;}}
    return __real_calloc(count,bytes);
}
extern "C" void *__real_realloc(void*,size_t);
extern "C" void *__wrap_realloc(void *p,size_t n) {raw_realloc_calls++;return __real_realloc(p,n);}
extern "C" void __wrap_free(void *ptr) {if(ptr&&ptr==watched_owner)owner_frees++;__real_free(ptr);}
extern "C" void *__real_ass_color_aligned_alloc(ASS_ColorMemory*,size_t,size_t,bool);
extern "C" void *__wrap_ass_color_aligned_alloc(ASS_ColorMemory *owner,size_t align,size_t bytes,bool zero) {
    allocator_calls++;allocation_bytes+=bytes;bool previous=inside_color_allocate;inside_color_allocate=true;
    void*result=__real_ass_color_aligned_alloc(owner,align,bytes,zero);inside_color_allocate=previous;return result;
}
extern "C" void check(int ok, const char *label) {
    if (!ok) { std::fprintf(stderr,"FAIL %s\n",label); std::exit(96); }
    checks++;
}
extern "C" void *__real_ass_aligned_alloc(size_t, size_t, bool);
extern "C" void *__wrap_ass_aligned_alloc(size_t align, size_t bytes, bool zero) {
    allocator_calls++; allocation_bytes+=bytes;
    return __real_ass_aligned_alloc(align,bytes,zero);
}
static void message(int level, const char *fmt, va_list args, void *) {
    if (level<=1) { std::vfprintf(stderr,fmt,args); std::fputc('\n',stderr); }
}
static std::vector<char> read(const char *name) {
    std::ifstream f(name,std::ios::binary);
    std::vector<char> data((std::istreambuf_iterator<char>(f)),{});
    check(f.is_open()&&!data.empty(),"font read"); return data;
}
static uint64_t image_hash(ASS_Image *images) {
    uint64_t h=1469598103934665603ULL;
    for(auto *i=images;i;i=i->next) {
        const int bpp=i->pixel_format==ASS_PIXEL_RGBA8?4:1;
        for(int y=0;y<i->h;y++) for(int x=0;x<i->w*bpp;x++)
            h=(h^i->bitmap[y*i->stride+x])*1099511628211ULL;
    }
    return h;
}
static size_t images(ASS_Image *p) { size_t n=0; for(;p;p=p->next)n++; return n; }
static std::string document(const std::string &family,bool complex=false,int count=40) {
    std::string s="[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n"
        "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n"
        "Style: Default,"+family+",32,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n"
        "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
    s+="Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,{\\an7\\pos(20,20)}A\n";
    if (complex) for(int n=0;n<count;n++)
        s+="Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an7\\pos(20,20)\\fs"+std::to_string(32+n)+"}A\n";
    s+="Dialogue: 0,0:00:02.00,0:00:03.00,Default,,0,0,0,,{\\an7\\pos(20,20)}A\n";
    return s;
}
static ASS_Renderer *renderer(ASS_Library *l,const char *family) {
    ASS_Renderer *r=ass_renderer_init(l);check(r!=nullptr,"renderer init");
    ass_set_frame_size(r,320,180);ass_set_storage_size(r,320,180);
    ass_set_fonts(r,nullptr,family,ASS_FONTPROVIDER_NONE,nullptr,0);
    return r;
}
static ASS_Track *track(ASS_Library *l,const std::string &family,bool complex=false) {
    auto s=document(family,complex);auto*t=ass_read_memory(l,s.data(),s.size(),nullptr);
    check(t!=nullptr,"track read");return t;
}
static void clear(ASS_Renderer *r) {
    budget_clear(r);
}
static ASS_Image *frame(ASS_Renderer *r,ASS_Track *t,long long time) {
    int change=-1;auto*i=ass_render_frame(r,t,time,&change);
    check(!budget_active(r),"color allocation scope restored");
    check(!budget_in_frame(r),"decode accounting ends with frame");
    check(!retained_slots(),"no decoded color slot retained between frames");
    check(budget_bytes(r)<=budget_max(r),"quota never exceeded");
    check(ass_color_memory_bytes(budget_memory(r))<=budget_live_limit(r),"live physical bytes remain bounded");
    check(ass_color_memory_allocations(budget_memory(r))<=budget_live_blocks(r),"live allocation count remains bounded");
    return i;
}

static bool same_frame(ASS_Image*a,ASS_Image*b){return live_signature(a)==live_signature(b);}
static void live_frames(ASS_Library*l,const char*family) {
    auto seq=live_document(family);seq.resize(seq.find("Dialogue:"));
    for(int n=0;n<8;n++)seq+="Dialogue: 0,0:00:0"+std::to_string(n)+".00,0:00:0"+std::to_string(n+1)+".00,Default,,0,0,0,,{\\an7\\pos(20,20)\\fs"+std::to_string(32+8*n)+"}A\n";
    auto*t=ass_read_memory(l,seq.data(),seq.size(),nullptr);check(t!=nullptr,"live sequence track");
    auto*r=renderer(l,family);check(!ass_set_color_memory_limits(r,48000,100000),"diagnostic live limit before color use");
    std::vector<ASS_Image*> held;int failed=-1;
    for(int n=0;n<8;n++){auto*i=frame(r,t,n*1000);if(ass_get_color_status(r)){check(!i&&budget_failed(r),"held-frame limit rejects complete frame");failed=n;break;}check(i!=nullptr,"held sequence visible control");ass_frame_ref(i);held.push_back(i);}
    check(failed>=2&&held.size()==size_t(failed),"multiple legal frames remain held before cumulative refusal");
    auto*memory=budget_memory(r);check(ass_color_memory_bytes(memory)>0&&ass_color_memory_peak(memory)<=48000,"held buffers stay counted through cache detachment");
    check(ass_set_color_memory_limits(r,1000,1)!=0,"cannot invalidate a live buffer account");
    auto*peer=renderer(l,family);auto*expected=frame(peer,t,failed*1000);check(expected&&ass_get_color_status(peer)==0&&budget_memory(peer)!=memory,"second renderer independent of held-frame exhaustion");
    for(auto*i:held)ass_frame_unref(i);held.clear();
    check(!ass_color_memory_bytes(memory)&&!ass_color_memory_allocations(memory),"last external refs release detached cache buffers");
    auto*recovered=frame(r,t,failed*1000);check(recovered&&ass_get_color_status(r)==0&&same_frame(recovered,expected),"same timestamp recovers with unchanged pixels and placement");
    ass_renderer_done(peer);ass_renderer_done(r);
    r=renderer(l,family);check(!ass_set_color_memory_limits(r,48000,100000),"cache-only diagnostic live limit");failed=-1;
    for(int n=0;n<8;n++){frame(r,t,n*1000);if(ass_get_color_status(r)){failed=n;break;}}
    check(failed>=2&&!ass_color_memory_bytes(budget_memory(r)),"cache-only live quota clears transient cache ownership");
    check(frame(r,t,failed*1000)&&ass_get_color_status(r)==0,"cache-only exhaustion recovers without limit change");ass_renderer_done(r);ass_free_track(t);
    auto*simple=track(l,family);r=renderer(l,family);check(!ass_set_color_memory_limits(r,1048576,2),"allocation-count diagnostic limit");
    check(!frame(r,simple,0)&&ass_get_color_status(r)==2&&!ass_color_memory_allocations(budget_memory(r)),"third temporary allocation cannot exceed block count");
    check(!ass_set_color_memory_limits(r,1048576,3),"empty failed account can be replaced");check(frame(r,simple,0)&&ass_get_color_status(r)==0,"allocation-count limit recovers after valid replacement");
    auto*m=budget_memory(r);ass_color_memory_ref(m);frame(r,simple,11000);clear(r);
    check(!ass_color_memory_bytes(m)&&ass_color_memory_references(m)==2,"observer alone keeps empty account alive");check(ass_set_color_memory_limits(r,1048576,3)!=0,"observer cannot be invalidated by reconfiguration");ass_color_memory_unref(m);
    check(!ass_set_color_memory_limits(r,1048576,3)&&!budget_memory(r),"unobserved empty account safely resets");ass_renderer_done(r);ass_free_track(simple);
}

static void profile_frames(ASS_Library*l,const char*family) {
    std::printf("\"profiles\":[");bool first=true;
    for(auto p:live_profiles){const char*selected=live_family(p,family);auto*r=renderer(l,selected);auto doc=live_document(selected,p.overrides,p.border_style);auto*t=live_track(l,doc);auto*im=frame(r,t,0);check(im&&ass_get_color_status(r)==0,"profile visible before holding frame");
        if(std::string(p.name)=="vector"||std::string(p.name)=="inverse")check(owned_color_images(im)>0,"vector clip owns a tracked RGBA buffer");
        if(std::string(p.name)=="background")check(images(im)>1&&owned_image_buffers(im)>0,"client background style creates a tracked owned mask");
        uint64_t signature=live_signature(im);size_t count=images(im);int style=t->styles[t->events[0].Style].BorderStyle;auto*m=budget_memory(r);check(m!=nullptr,"profile uses independent color account");ass_color_memory_ref(m);ass_frame_ref(im);ass_free_track(t);ass_renderer_done(r);
        check(live_signature(im)==signature&&ass_color_memory_bytes(m)>0,"clipped/filtered/background frames survive renderer close");ass_frame_unref(im);
        check(!ass_color_memory_bytes(m)&&!ass_color_memory_allocations(m)&&ass_color_memory_references(m)==1,"profile releases every aligned color allocation after last frame");ass_color_memory_unref(m);
        if(!first)std::printf(",");first=false;std::printf("{\"name\":\"%s\",\"images\":%zu,\"borderStyle\":%d,\"signature\":\"%016llx\"}",p.name,count,style,(unsigned long long)signature);
    }
    std::printf("],");
}
static void work_profiles(ASS_Library*l,const char*family)
{
    for(auto p:live_profiles) {
        const char*selected=live_family(p,family);
        auto doc=live_document(selected,p.overrides,p.border_style);
        auto*t=live_track(l,doc);auto*r=renderer(l,selected);
        auto*im=frame(r,t,0);check(im&&ass_get_color_status(r)==0,"work profile positive control");
        const uint64_t signature=live_signature(im);
        size_t used[3];for(int k=0;k<3;k++)used[k]=budget_work_used(r,k);
        check(used[1]>0&&used[2]==images(im),"cold image and pixel work are charged independently");
        if(std::string(p.name)=="filtered"||std::string(p.name)=="vector"||std::string(p.name)=="inverse")
            check(used[0]>0,"contour or vector clip has actual geometry allocation traffic");
        ass_frame_ref(im);
        for(int k=0;k<3;k++)if(used[k])for(int delta=-1;delta<=1;delta++) {
            auto*limited=renderer(l,selected);budget_work_limit(limited,k,used[k]+delta);
            auto*out=frame(limited,t,0);
            if(delta<0)check(!out&&ass_get_color_status(limited)==2&&budget_failed(limited),"cold geometry/work/image N-1 rejects complete frame");
            else check(out&&ass_get_color_status(limited)==0&&live_signature(out)==signature,"cold geometry/work/image exact and plus-one preserve ordered pixels");
            check(budget_work_used(limited,k)<=used[k]+delta,"work stage counter never overflows allowance");
            budget_work_limit(limited,k,k==0?67108864:k==1?265420800:100000);
            out=frame(limited,t,0);
            check(out&&ass_get_color_status(limited)==0&&live_signature(out)==signature,"same timestamp recovers without poisoned geometry or clip cache");
            check(live_signature(im)==signature,"work quota failure cannot damage externally held frame");
            ass_renderer_done(limited);
        }
        // Cached pixels are free of decode/allocation traffic, but every new
        // output fragment still needs an image and presentation allowance.
        budget_work_limit(r,2,0);
        check(!frame(r,t,0)&&ass_get_color_status(r)==2,"warm cache cannot bypass image-count quota");
        budget_work_limit(r,2,100000);
        check(frame(r,t,0)&&ass_get_color_status(r)==0,"image-count failure recovers on same frame");
        ass_free_track(t);ass_renderer_done(r);
        check(live_signature(im)==signature,"held frame survives work-account owner destruction");ass_frame_unref(im);
    }
}

static size_t default_work_units,default_geometry_bytes;
static void default_work_stress(ASS_Library*l,const char*family)
{
    auto doc=document(family,true,400);auto*t=ass_read_memory(l,doc.data(),doc.size(),nullptr);
    check(t!=nullptr,"production work-quota stress input");auto*r=renderer(l,family);
    auto*simple=frame(r,t,0);check(simple&&ass_get_color_status(r)==0,"work stress starts with visible simple frame");
    const uint64_t hash=live_signature(simple);ass_frame_ref(simple);
    check(!frame(r,t,1000)&&ass_get_color_status(r)==2&&budget_failed(r),"real default work quota rejects cumulative valid glyph work");
    default_work_units=budget_work_used(r,1);
    check(default_work_units>200000000&&default_work_units<=265420800,"real work traffic approaches independent production default");
    check(budget_bytes(r)<134217728&&!budget_work_used(r,0),"work stress remains below allocation default and needs no contour allocation");
    check(frame(r,t,2000)&&ass_get_color_status(r)==0&&live_signature(simple)==hash,"simple recovery and externally retained frame after default work exhaustion");
    ass_free_track(t);ass_renderer_done(r);ass_frame_unref(simple);

    doc=document(family,true,80);size_t at=0;
    while((at=doc.find("\\fs",at))!=std::string::npos){doc.insert(at,"\\bord2");at+=8;}
    t=ass_read_memory(l,doc.data(),doc.size(),nullptr);check(t!=nullptr,"production contour-quota stress input");r=renderer(l,family);
    // Keep the geometry default intact while independently isolating it from
    // the new work quota. Existing bitmap/decode/live defaults stay enabled.
    budget_work_limit(r,1,SIZE_MAX);
    check(!frame(r,t,1000)&&ass_get_color_status(r)==2&&budget_failed(r),"real default geometry quota rejects cumulative bounded contours");
    default_geometry_bytes=budget_work_used(r,0);
    check(default_geometry_bytes>62000000&&default_geometry_bytes<=67108864,"real geometry requests approach independent 64MiB default");
    check(budget_bytes(r)<134217728,"contour default exhaustion occurs below bitmap allocation default");
    check(frame(r,t,2000)&&ass_get_color_status(r)==0,"simple frame recovers after default contour exhaustion");
    ass_free_track(t);ass_renderer_done(r);
}

int main(int argc,char**argv) {
    if(argc==2&&std::string(argv[1])=="allocator-negative") { allocator(true);return 0; }
    if(argc!=4&&argc!=5)return 2;
    if(argc==5&&std::string(argv[4])=="retained-negative") {
        auto font=read(argv[1]);auto*l=ass_library_init();ass_set_message_cb(l,message,nullptr);ass_add_font(l,"color.ttf",font.data(),font.size());
        auto*r=renderer(l,argv[2]);auto*t=track(l,argv[2]);int changed=0;auto*im=ass_render_frame(r,t,0,&changed);size_t retained=retained_slots();
        std::printf("{\"visible\":%s,\"retainedSlots\":%zu,\"loads\":%zu}\n",im?"true":"false",retained,ft_loads);
        ass_free_track(t);ass_renderer_done(r);ass_library_done(l);
        check(retained==0,"old renderer must release decoded slot after copying raster");return 0;
    }
    arithmetic();allocator(false);memory_allocators();work_primitives();
    auto font=read(argv[1]),outline=read(argv[3]);ASS_Library*l=ass_library_init();check(l!=nullptr,"library init");
    ass_set_message_cb(l,message,nullptr);ass_add_font(l,"color.ttf",font.data(),font.size());ass_add_font(l,"vector.ttf",outline.data(),outline.size());
    if(argc==5){auto advance=read(argv[4]);ass_add_font(l,"advance.ttf",advance.data(),advance.size());}
    check(ass_set_color_memory_limits(nullptr,1,1)!=0,"null renderer cannot set live policy");live_frames(l,argv[2]);work_profiles(l,argv[2]);default_work_stress(l,argv[2]);
    std::printf("{");profile_frames(l,argv[2]);
    ASS_Renderer*r=renderer(l,argv[2]);ASS_Track*t=track(l,argv[2]);
    auto*i=frame(r,t,0);check(i&&ass_get_color_status(r)==0,"normal color visible");
    const size_t cost=budget_bytes(r);const uint64_t hash=image_hash(i);check(cost>0,"cold frame charges actual color allocations");
    ASS_ColorMemory*owner=budget_memory(r);check(owner!=nullptr&&ass_color_memory_bytes(owner)>0,"renderer owns independent live account");
    ass_color_memory_ref(owner);watched_owner=owner;
    check(ass_set_color_memory_limits(r,1,1)!=0,"live account cannot be replaced while pixels/observer exist");
    check(hash==UINT64_C(0x0b0b979405383b83),"pixels unchanged from independently captured prior color candidate");
    size_t decode_cost[3];for(int kind=0;kind<3;kind++){decode_cost[kind]=budget_resource_bytes(r,kind);check(decode_cost[kind]>0,"actual decode stage accounted");}
    for(int kind=0;kind<3;kind++)for(int delta=-1;delta<=1;delta++) {
        auto*limited=renderer(l,argv[2]);budget_resource_limit(limited,kind,decode_cost[kind]+delta);
        auto*out=frame(limited,t,0);
        if(delta<0)check(!out&&ass_get_color_status(limited)==2&&budget_failed(limited),"decode stage N-1 fails without publishing partial frame");
        else check(out&&ass_get_color_status(limited)==0&&image_hash(out)==hash,"decode stage exact and plus-one preserve raster");
        budget_resource_limit(limited,kind,kind==2?33177600:134217728);
        auto*recovered=frame(limited,t,0);
        check(recovered&&ass_get_color_status(limited)==0&&image_hash(recovered)==hash,"decode quota failure cannot poison metric/outline caches on same-timestamp retry");
        ass_renderer_done(limited);
    }
    auto*limited=renderer(l,argv[2]);budget_resource_limit(limited,0,0);
    check(!frame(limited,t,0)&&ass_get_color_status(limited)==2,"zero encoded allowance fails on cold metrics");
    auto*peer=renderer(l,argv[2]);check(frame(peer,t,0)&&ass_get_color_status(peer)==0,"another FreeType library remains independent");
    budget_resource_limit(limited,0,134217728);check(frame(limited,t,0)&&ass_get_color_status(limited)==0,"encoded failure recovers after peer render");
    ass_renderer_done(peer);ass_renderer_done(limited);
    for(const char*override_text:{"\\bord2\\shad1","\\u1\\blur2"}) {
        auto styled=document(argv[2]);auto end=styled.find("}A");styled.replace(end,2,std::string(override_text)+"}A");
        auto*styled_track=ass_read_memory(l,styled.data(),styled.size(),nullptr);auto*styled_renderer=renderer(l,argv[2]);
        check(frame(styled_renderer,styled_track,0)&&ass_get_color_status(styled_renderer)==0,"border and decoration copies release FT raster on completion");
        ass_free_track(styled_track);ass_renderer_done(styled_renderer);
    }
    ass_frame_ref(i);ASS_Image*held=i;
    budget_limit(r,0);
    check(frame(r,t,0)&&ass_get_color_status(r)==0&&!budget_bytes(r),"warm cache needs no allocation");
    const size_t warm_live=ass_color_memory_bytes(owner),warm_count=ass_color_memory_allocations(owner);
    check(frame(r,t,0)&&ass_color_memory_bytes(owner)==warm_live&&ass_color_memory_allocations(owner)==warm_count,"cache hit does not double-count shared color buffers");
    for(int kind=0;kind<3;kind++)check(!budget_resource_bytes(r,kind),"warm frame needs no encoded read or PNG work");
    clear(r);budget_limit(r,cost-1);
    check(!frame(r,t,0)&&ass_get_color_status(r)==2&&budget_failed(r),"cold cost minus one fails atomically");
    check(image_hash(held)==hash,"externally held previous frame survives quota failure");
    budget_limit(r,cost);
    check(frame(r,t,0)&&ass_get_color_status(r)==0&&budget_bytes(r)==cost,"failed constructors do not poison exact-quota retry");
    clear(r);budget_limit(r,cost+1);
    check(frame(r,t,0)&&ass_get_color_status(r)==0,"cost plus one recovers");
    ass_free_track(t);t=track(l,argv[2],true);clear(r);budget_limit(r,cost*2);
    check(frame(r,t,0)&&ass_get_color_status(r)==0,"simple before complex");
    check(!frame(r,t,1000)&&ass_get_color_status(r)==2,"many individually valid glyphs exceed cumulative frame budget");
    ASS_Renderer*second=renderer(l,argv[2]);
    check(frame(second,t,1000)&&ass_get_color_status(second)==0&&!budget_failed(second),"second renderer independent from first failure");
    const size_t complex_cost=budget_bytes(second);
    check(complex_cost>cost*2,"complex budget independent of per-bitmap limits");
    check(frame(r,t,2000)&&ass_get_color_status(r)==0,"complex to simple recovery");
    check(!frame(r,t,1000)&&ass_get_color_status(r)==2,"same complex fails again after simple recovery");
    check(!frame(r,t,4000)&&ass_get_color_status(r)==0&&!budget_failed(r),"empty frame clears transient status");
    budget_limit(r,134217728);
    check(frame(r,t,1000)&&ass_get_color_status(r)==0,"same complex renders after quota restored");
    check(image_hash(held)==hash,"old frame survives repeated cache flushes");
    auto bigdoc=document(argv[2],true,400);
    auto *big=ass_read_memory(l,bigdoc.data(),bigdoc.size(),nullptr);
    check(big!=nullptr,"default-limit complex track read");clear(r);
    budget_work_limit(r,1,SIZE_MAX); // Isolate the established ASS allocation boundary from the new work stage.
    check(!frame(r,big,1000)&&ass_get_color_status(r)==2&&budget_failed(r),"real default quota rejects cumulative large frame");
    const size_t default_bytes=budget_bytes(r);
    check(default_bytes>125829120&&default_bytes<=134217728,"actual default allocation traffic reaches independent 120 to 128 MiB boundary");
    check(frame(r,t,2000)&&ass_get_color_status(r)==0,"simple frame recovers after real default exhaustion");
    ass_free_track(big);budget_work_limit(r,1,265420800);
    FT_Face f=nullptr;check(!FT_New_Memory_Face(budget_freetype(r),reinterpret_cast<const FT_Byte*>(outline.data()),outline.size(),0,&f),"vector face read");
    std::string family=f->family_name;FT_Done_Face(f);
    auto*mask=track(l,family);budget_limit(r,0);
    for(int k=0;k<3;k++)budget_work_limit(r,k,0);
    auto*mi=frame(r,mask,0);check(mi&&ass_get_color_status(r)==0&&!budget_bytes(r),"plain vector frame unaffected by zero color quota");
    for(int kind=0;kind<3;kind++)check(!budget_resource_bytes(r,kind),"plain vector path bypasses PNG accounting");
    for(auto*p=mi;p;p=p->next)check(p->pixel_format==ASS_PIXEL_MASK8,"vector retains MASK8 format");
    for(int k=0;k<3;k++)check(!budget_work_used(r,k),"ordinary vector remains outside color geometry/work/image quotas");
    ass_free_track(mask);ass_free_track(t);ass_renderer_done(second);ass_renderer_done(r);
    check(image_hash(held)==hash,"externally held frame survives renderer destruction");ass_frame_unref(held);ass_library_done(l);
    check(!owner_frees&&!ass_color_memory_bytes(owner)&&!ass_color_memory_allocations(owner)&&ass_color_memory_references(owner)==1,"last frame release leaves only independent observer");
    ass_color_memory_unref(owner);check(owner_frees==1,"last observer frees owner after renderer and held frame");watched_owner=nullptr;
    std::printf("\"defaultWorkUnits\":%zu,\"defaultGeometryBytes\":%zu,",default_work_units,default_geometry_bytes);
    std::printf("\"passed\":true,\"checks\":%zu,\"coldBytes\":%zu,\"complexBytes\":%zu,\"defaultExhaustionBytes\":%zu,\"allocatorCalls\":%zu,\"requestedBytes\":%zu,\"heldFrameHash\":\"%016llx\",\"scope\":\"actual libass frame/decode/live allocation,cache recovery and deferred ownership;geometry and work quotas included;not whole renderer memory or app playback\"}\n",checks,cost,complex_cost,default_bytes,allocator_calls,allocation_bytes,(unsigned long long)hash);
}
