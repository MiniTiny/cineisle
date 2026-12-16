extern "C" {
#include <ass/ass.h>
#include "ass_color_memory.h"
ASS_ColorMemory *default_owner(ASS_Renderer*);
size_t default_live_bytes(ASS_Renderer*);
size_t default_live_blocks(ASS_Renderer*);
int default_failed(ASS_Renderer*);
void *default_alloc(ASS_ColorMemory*,size_t,size_t,bool);
void default_free(void*);
void ass_frame_ref(ASS_Image*);
void ass_frame_unref(ASS_Image*);
}
#include "live-public.h"
#include <fstream>
#include <iterator>
#include <vector>
#include <cstdlib>
#include <cstdarg>
static size_t checks,backing_calls;
static bool inside;
extern "C" void*__real_malloc(size_t);
extern "C" void*__real_calloc(size_t,size_t);
extern "C" void*__real_ass_color_aligned_alloc(ASS_ColorMemory*,size_t,size_t,bool);
extern "C" void*__wrap_malloc(size_t n){if(inside)backing_calls++;return __real_malloc(n);}
extern "C" void*__wrap_calloc(size_t n,size_t k){if(inside)backing_calls++;return __real_calloc(n,k);}
extern "C" void*__wrap_ass_color_aligned_alloc(ASS_ColorMemory*m,size_t a,size_t n,bool zero){
    bool previous=inside;inside=true;void*p=__real_ass_color_aligned_alloc(m,a,n,zero);inside=previous;return p;
}
static void check(bool ok,const char*name){if(!ok){std::fprintf(stderr,"FAIL %s\n",name);std::exit(96);}checks++;}
static void message(int level,const char*fmt,va_list args,void*){if(level<=1){std::vfprintf(stderr,fmt,args);std::fputc('\n',stderr);}}
static ASS_Renderer*renderer(ASS_Library*l){
    auto*r=ass_renderer_init(l);check(r,"renderer init");ass_set_frame_size(r,320,180);ass_set_storage_size(r,320,180);
    ass_set_fonts(r,nullptr,"BudgetConsumersmall",ASS_FONTPROVIDER_NONE,nullptr,0);
    check(default_live_bytes(r)==268435456&&default_live_blocks(r)==100000,"real renderer has independent production byte/count defaults");return r;
}
int main(int argc,char**argv){
    if(argc!=2)return 2;
    std::ifstream stream(argv[1],std::ios::binary);std::vector<char>font((std::istreambuf_iterator<char>(stream)),{});
    check(stream.is_open()&&!font.empty(),"known font read");auto*l=ass_library_init();check(l,"library init");ass_set_message_cb(l,message,nullptr);
    ass_add_font(l,"color.ttf",font.data(),font.size());auto*r=renderer(l);
    auto doc=live_document("BudgetConsumersmall");auto at=doc.find("Dialogue:");check(at!=std::string::npos,"independent ASS event header");doc.resize(at);
    for(int n=0;n<80;n++){
        char line[256];std::snprintf(line,sizeof(line),"Dialogue: 0,0:%02d:%02d.00,0:%02d:%02d.00,Default,,0,0,0,,{\\an7\\pos(20,20)\\fs%d}A\n",n/60,n%60,(n+1)/60,(n+1)%60,1024+n);
        doc+=line;
    }
    auto*t=live_track(l,doc);check(t,"live production stress track parsed");std::vector<ASS_Image*>held;
    ASS_ColorMemory*owner=nullptr;int failed=-1;uint64_t held_hash=0;
    for(int n=0;n<80;n++){
        int changed=0;auto*im=ass_render_frame(r,t,n*1000,&changed);
        if(ass_get_color_status(r)){
            check(!im&&default_failed(r),"default live-byte exhaustion rejects complete frame");failed=n;break;
        }
        check(im&&changed,"unique large color frame visible before holding");
        if(!owner){owner=default_owner(r);check(owner,"default owner created lazily");ass_color_memory_ref(owner);held_hash=live_signature(im);}
        check(ass_color_memory_bytes(owner)<=268435456,"default live physical requests never overrun256MiB");
        ass_frame_ref(im);held.push_back(im);
    }
    check(failed>0&&held.size()==size_t(failed),"real default refuses while many legal frames remain externally held");
    const size_t peak=ass_color_memory_peak(owner),bytes=ass_color_memory_bytes(owner);
    check(peak>251658240&&peak<=268435456&&bytes>0,"real live byte traffic approaches production256MiB bound");
    check(live_signature(held.front())==held_hash,"default exhaustion preserves first externally held image");
    auto*peer=renderer(l);int changed=0;auto*expected=ass_render_frame(peer,t,failed*1000,&changed);
    check(expected&&ass_get_color_status(peer)==0&&default_owner(peer)!=owner,"peer renderer independent from production live exhaustion");
    uint64_t expected_hash=live_signature(expected);
    for(auto*im:held)ass_frame_unref(im);held.clear();
    check(!ass_color_memory_bytes(owner)&&!ass_color_memory_allocations(owner),"last old frame releases all detached cache allocations");
    auto*recovered=ass_render_frame(r,t,failed*1000,&changed);
    check(recovered&&ass_get_color_status(r)==0&&live_signature(recovered)==expected_hash,"same timestamp recovers after default-held buffers are freed");
    ass_frame_ref(recovered);ass_renderer_done(peer);ass_renderer_done(r);ass_free_track(t);
    check(live_signature(recovered)==expected_hash&&ass_color_memory_bytes(owner)>0,"recovered frame survives renderer destruction at actual default");
    ass_frame_unref(recovered);
    check(!ass_color_memory_bytes(owner)&&!ass_color_memory_allocations(owner)&&ass_color_memory_references(owner)==1,"last frame leaves only independent observer");ass_color_memory_unref(owner);

    // Exercise the production count with real backing allocations; the byte
    // ceiling remains enabled and is deliberately far from exhaustion.
    owner=ass_color_memory_create(268435456,100000);check(owner,"default count owner created");
    std::vector<void*>blocks;blocks.reserve(100000);
    for(size_t n=0;n<100000;n++){
        void*p=default_alloc(owner,1,1,false);check(p,"real allocation admitted up to count default");blocks.push_back(p);
    }
    size_t before=backing_calls;
    check(ass_color_memory_allocations(owner)==100000&&ass_color_memory_bytes(owner)==2500000,"exact100000 physical allocations counted including independent64bit headers");
    check(!default_alloc(owner,1,1,false)&&backing_calls==before,"allocation100001 refused before backing malloc");
    for(auto*p:blocks)default_free(p);
    check(!ass_color_memory_bytes(owner)&&!ass_color_memory_allocations(owner)&&ass_color_memory_references(owner)==1,"every real block releases its quota and owner reference");
    ass_color_memory_unref(owner);ass_library_done(l);
    std::printf("{\"passed\":true,\"checks\":%zu,\"heldFramesBeforeDefaultRefusal\":%zu,\"peakLiveBytes\":%zu,\"heldBytesAtRefusal\":%zu,\"defaultLiveBytes\":268435456,\"defaultLiveAllocations\":100000,\"realCountBoundaryBytes\":2500000,\"scope\":\"actual product libass defaults,held buffers,count preallocation,recovery and lifetime;not whole process RSS or app playback\"}\n",checks,size_t(failed),peak,bytes);
}
