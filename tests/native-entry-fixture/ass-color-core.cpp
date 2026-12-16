// Production AssRenderer with explicitly supplied ASS_Image nodes. This tests the
// consumer, not font selection, parsing, rasterization, native UI or video decode.
#include "../../entry/src/main/cpp/ass/AssRenderer.h"
#include "ass-engine.h"
#include <array>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>
namespace {
int checks = 0;
void Check(bool value, const char *message) { if (!value) throw std::runtime_error(message); ++checks; }
ASS_Image Image(std::vector<uint8_t> &pixels, int width, int height, int stride,
    int x, int y, uint32_t color, int format)
{
    ASS_Image image{}; image.w=width; image.h=height; image.stride=stride;
    image.dst_x=x; image.dst_y=y; image.color=color; image.bitmap=pixels.data(); image.pixel_format=format;
    return image;
}
void Error(const std::shared_ptr<cineisle::AssRenderer> &renderer, const char *message)
{
    std::string error;
    try { renderer->Render(1000,4,3,4,3); } catch (const std::exception &e) { error=e.what(); }
    Check(error==message,"consumer failed to reject invalid image/status");
}
}
int main(int argc,char **argv)
{
    try {
        Check(argc==2,"font fixture path required");
        auto renderer=cineisle::AssRenderer::Create("fixture",argv[1],"");
        std::vector<uint8_t> rgba{64,32,16,128};
        // Authored RGB is ignored for intrinsic color, but its transparency applies
        // to every premultiplied channel. Fixed independent analytical goldens.
        const std::array<std::array<uint8_t,4>,4> expected{{{64,32,16,128},{32,16,8,64},{0,0,0,1},{0,0,0,0}}};
        const uint32_t colors[]{0xFF00FF00,0x00FF0080,0xFFFFFFFE,0xFF0000FF};
        for(size_t i=0;i<4;++i){
            ass_fixture::SetImages({Image(rgba,1,1,4,1,1,colors[i],ASS_PIXEL_RGBA8)});
            const auto frame=renderer->Render(1000,4,3,4,3);
            Check(frame.changed,"changed frame not published");
            if(i==3){Check(!frame.present&&frame.pixels.empty(),"transparent image not empty");continue;}
            Check(frame.present&&frame.left==1&&frame.top==1&&frame.width==1&&frame.height==1,"color crop geometry");
            Check(frame.pixels==std::vector<uint8_t>(expected[i].begin(),expected[i].end()),"intrinsic premultiplied color/opacity");
        }
        std::vector<uint8_t> red{255}, blue{0,0,128,128},green{255};
        auto bottom=Image(red,1,1,1,0,0,0xFF000000,ASS_PIXEL_MASK8);
        auto middle=Image(blue,1,1,4,0,0,0x00FF0000,ASS_PIXEL_RGBA8);
        auto top=Image(green,1,1,1,0,0,0x00FF0080,ASS_PIXEL_MASK8);
        ass_fixture::SetImages({bottom,middle,top});
        auto frame=renderer->Render(1000,4,3,4,3);
        Check(frame.pixels==std::vector<uint8_t>({64,127,64,255}),"mask/color/mask paint order");
        ass_fixture::SetImages({top,middle,bottom});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.pixels==std::vector<uint8_t>({255,0,0,255}),"reversed paint order");
        // The final row ends after one occupied RGBA pixel. ASan catches readers
        // that assume either padded final rows or width measured in bytes.
        std::vector<uint8_t> rows{255,0,0,255,0,255,0,255,91,92,93,94,0,0,255,255,255,255,255,255};
        ass_fixture::SetImages({Image(rows,2,2,12,-1,-1,0,ASS_PIXEL_RGBA8)});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.present&&frame.left==0&&frame.top==0&&frame.width==1&&frame.height==1,"clipped RGBA offset");
        Check(frame.pixels==std::vector<uint8_t>({255,255,255,255}),"last-row minimum bytes and 4-byte x offset");
        ass_fixture::SetImages({Image(rows,2,2,12,3,2,0,ASS_PIXEL_RGBA8)});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.left==3&&frame.top==2&&frame.width==1&&frame.height==1&&frame.pixels==std::vector<uint8_t>({255,0,0,255}),"right/bottom canvas clipping");
        // Ordinary masks retain their combined rounding. This overlap is a
        // counterexample to rounding source and destination RGB separately.
        std::vector<uint8_t> cov{1},destination{1,0,0,255};
        ass_fixture::SetImages({Image(destination,1,1,4,0,0,0,ASS_PIXEL_RGBA8),Image(cov,1,1,1,0,0,0x80000000,ASS_PIXEL_MASK8)});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.pixels==std::vector<uint8_t>({1,0,0,255}),"legacy mask combined rounding changed");
        auto bad=Image(rgba,1,1,4,0,0,0,7);ass_fixture::SetImages({bad});
        Error(renderer,"ass_frame_invalid");
        // Even with no new libass change the consumer must retry a rejected
        // frame, rather than retaining the preceding successful image forever.
        ass_fixture::SetRenderState(0,0);ass_fixture::SetImages({middle});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.changed&&frame.pixels==blue,"failed frame with changed=0 was not retried");
        const auto owned=frame.pixels;
        blue.assign({0,128,0,128});
        Check(frame.pixels==owned,"returned pixel storage aliases libass");
        auto unchanged=renderer->Render(1000,4,3,4,3);
        Check(!unchanged.changed&&!unchanged.present&&unchanged.pixels.empty(),"unchanged omission contract");
        ass_fixture::SetRenderState(0,1);Error(renderer,"ass_native_failed");
        ass_fixture::SetRenderState(0,2);Error(renderer,"ass_native_failed");
        ass_fixture::SetRenderState(0,0);
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.changed&&frame.present,"color failure recovery lost refresh");
        ass_fixture::SetRenderState(1,0);bad=Image(rgba,1,1,3,0,0,0,ASS_PIXEL_RGBA8);ass_fixture::SetImages({bad});
        Error(renderer,"ass_frame_invalid");
        ass_fixture::SetRenderState(0,0);ass_fixture::SetImages({});
        frame=renderer->Render(1000,4,3,4,3);
        Check(frame.changed&&!frame.present&&frame.pixels.empty(),"empty recovery must clear previous image");
        frame=renderer->Render(1000,4,3,4,3);Check(!frame.changed,"successful empty retry did not reset refresh");
        renderer->Close();
        std::cout<<checks<<" ASS typed consumer checks passed; explicit libass fixture, no font/UI/decode claim.\n";
    } catch(const std::exception &e){std::cerr<<e.what()<<'\n';return 1;}
}
