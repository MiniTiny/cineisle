#include <ass/ass.h>
#include <cstdint>
#include <string>
#include <cstdio>

static std::string live_document(const std::string&family,const std::string&overrides="",int border_style=1) {
    return "[Script Info]\nScriptType: v4.00+\nPlayResX: 320\nPlayResY: 180\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,"+family+",32,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,"+std::to_string(border_style)+",0,0,7,0,0,0,1\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:00.00,0:00:10.00,Default,,0,0,0,,{\\an7\\pos(20,20)"+overrides+"}A\n";
}
static uint64_t live_signature(ASS_Image *images) {
    uint64_t hash=1469598103934665603ULL;
    auto number=[&](uint64_t value){for(unsigned n=0;n<8;n++)hash=(hash^((value>>(n*8))&255))*1099511628211ULL;};
    for(auto*i=images;i;i=i->next){number(i->w);number(i->h);number(i->stride);number(i->dst_x);number(i->dst_y);number(i->color);number(i->type);number(i->pixel_format);
        int bpp=i->pixel_format==ASS_PIXEL_RGBA8?4:1;for(int y=0;y<i->h;y++)for(int x=0;x<i->w*bpp;x++)hash=(hash^i->bitmap[y*i->stride+x])*1099511628211ULL;}
    return hash;
}
struct LiveProfile {const char*name;const char*overrides;int border_style;};
static ASS_Track *live_track(ASS_Library*l,std::string&doc) {return ass_read_memory(l,doc.data(),doc.size(),nullptr);}
static const char* live_family(const LiveProfile&p,const char*family){return p.border_style==4?"BudgetConsumerAdvance":family;}
static size_t live_images(ASS_Image*im){size_t n=0;for(;im;im=im->next)n++;return n;}
static const LiveProfile live_profiles[]={
    {"plain","",1},
    {"vector","\\clip(m 0 0 l 80 0 80 80 0 80)",1},
    {"inverse","\\iclip(m 24 24 l 48 24 48 48 24 48)",1},
    {"filtered","\\bord2\\shad1\\blur1\\u1",1},
    {"background","",4}
};
