#include "live-public.h"
#include <fstream>
#include <iterator>
#include <vector>
extern "C" int ass_set_color_memory_limits(ASS_Renderer*,size_t,size_t) __attribute__((weak));
static ASS_Renderer *make(ASS_Library*l,const char*family){auto*r=ass_renderer_init(l);if(!r)std::exit(2);ass_set_frame_size(r,320,180);ass_set_storage_size(r,320,180);ass_set_fonts(r,nullptr,family,ASS_FONTPROVIDER_NONE,nullptr,0);return r;}
int main(int argc,char**argv) {
    if(argc!=4&&argc!=5)return 1;std::ifstream in(argv[1],std::ios::binary);std::vector<char>font((std::istreambuf_iterator<char>(in)),{});if(font.empty())return 2;
    auto*l=ass_library_init();ass_add_font(l,"color.ttf",font.data(),font.size());
    std::ifstream advance_in(argv[3],std::ios::binary);std::vector<char>advance((std::istreambuf_iterator<char>(advance_in)),{});if(advance.empty())return 2;ass_add_font(l,"advance.ttf",advance.data(),advance.size());
    if(argc==5&&std::string(argv[4])=="golden"){
        std::printf("{\"profiles\":[");bool first=true;
        for(auto p:live_profiles){const char*family=live_family(p,argv[2]);auto*r=make(l,family);auto doc=live_document(family,p.overrides,p.border_style);auto*t=live_track(l,doc);int changed=0;auto*im=ass_render_frame(r,t,0,&changed);if(!im||ass_get_color_status(r))return 3;
            if(!first)std::printf(",");first=false;std::printf("{\"name\":\"%s\",\"images\":%zu,\"borderStyle\":%d,\"signature\":\"%016llx\"}",p.name,live_images(im),t->styles[t->events[0].Style].BorderStyle,(unsigned long long)live_signature(im));ass_free_track(t);ass_renderer_done(r);}
        ass_library_done(l);std::printf("]}\n");return 0;
    }
    auto doc=live_document(argv[2]);auto*t=ass_read_memory(l,doc.data(),doc.size(),nullptr);auto*r=make(l,argv[2]);int changed=0;auto*positive=ass_render_frame(r,t,0,&changed);bool visible=false;for(auto*i=positive;i;i=i->next)if(i->pixel_format==ASS_PIXEL_RGBA8&&i->w&&i->h)visible=true;if(!visible||ass_get_color_status(r))return 4;ass_renderer_done(r);
    r=make(l,argv[2]);bool available=ass_set_color_memory_limits!=nullptr;int configured=available?ass_set_color_memory_limits(r,0,0):-1;auto*im=ass_render_frame(r,t,0,&changed);int status=ass_get_color_status(r);std::printf("{\"positiveVisible\":true,\"available\":%s,\"configured\":%d,\"rejected\":%s,\"status\":%d}\n",available?"true":"false",configured,im?"false":"true",status);ass_free_track(t);ass_renderer_done(r);ass_library_done(l);
    return available&&configured==0&&!im&&status==2?0:96;
}
