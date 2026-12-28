#include <ft2build.h>
#include FT_FREETYPE_H
#include FT_MODULE_H
#include FT_BITMAP_H
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>

/* Missing extensions stay missing in the original-library negative control. */
extern FT_Error FT_Library_Set_Color_Glyph_Budget(FT_Library,FT_Color_Glyph_Budget_Func,FT_Pointer) __attribute__((weak));
extern FT_Error FT_GlyphSlot_Clear_Bitmap(FT_GlyphSlot) __attribute__((weak));
static size_t checks;
static void check(int ok,const char *name) {
    if (!ok) { fprintf(stderr,"FAIL %s\n",name);exit(96); } checks++;
}
typedef union Header Header;
union Header { struct { Header *next;size_t bytes; } v;max_align_t alignment; };
typedef struct {
    Header *head;size_t live,peak,calls,max_request;
    unsigned long next_record,precharged;
    void *record;
    size_t matched_color_requests;
} Memory;
static void *allocate(FT_Memory memory,long bytes) {
    Memory*m=memory->user;
    int record_request=m->next_record!=0;
    if(record_request){check((unsigned long)bytes==m->next_record,"encoded record reservation precedes exact backing request");m->next_record=0;}
    else if(m->record){check(m->precharged==(unsigned long)bytes,"every allocation inside a live color record is precharged");m->precharged=0;m->matched_color_requests++;}
    if(bytes<=0||(size_t)bytes>12582912||(size_t)bytes>25165824-m->live)return NULL;
    Header*h=malloc(sizeof(*h)+(size_t)bytes);if(!h)return NULL;
    h->v.next=m->head;h->v.bytes=bytes;m->head=h;m->live+=bytes;m->calls++;
    if(m->live>m->peak)m->peak=m->live;if((size_t)bytes>m->max_request)m->max_request=bytes;
    if(record_request)m->record=h+1;
    return h+1;
}
static void release(FT_Memory memory,void *pointer) {
    if(!pointer)return;Memory*m=memory->user;Header**p=&m->head;
    while(*p&&((void*)(*p+1))!=pointer)p=&(*p)->v.next;
    check(*p!=NULL,"allocator never frees borrowed/unowned storage");Header*h=*p;*p=h->v.next;m->live-=h->v.bytes;
    if(pointer==m->record)m->record=NULL;
    free(h);
}
static void *resize(FT_Memory memory,long old_size,long new_size,void *pointer) {
    if(new_size<=0){release(memory,pointer);return NULL;}void*next=allocate(memory,new_size);if(!next)return NULL;
    if(pointer)memcpy(next,pointer,(size_t)(old_size<new_size?old_size:new_size));release(memory,pointer);return next;
}
typedef struct {unsigned char *data;size_t size,start,record_bytes,record_reads,read_bytes,closed;int track;} Source;
static unsigned long read_stream(FT_Stream stream,unsigned long offset,unsigned char *buffer,unsigned long count) {
    Source*s=stream->descriptor.pointer;if(offset>s->size||count>s->size-offset)return count?0:1;
    if(count){if(s->track){s->read_bytes+=count;if(offset<s->start+s->record_bytes&&offset+count>s->start)s->record_reads++;}memcpy(buffer,s->data+offset,count);}return count;
}
static void close_stream(FT_Stream stream){Source*s=stream->descriptor.pointer;s->closed++;}
typedef struct {unsigned long used[3],limits[3],calls[3],denials[3];int failed;Memory *memory;} Budget;
static FT_Bool account(void *user,FT_Color_Glyph_Resource kind,unsigned long amount) {
    Budget*b=user;check((unsigned)kind<3,"typed resource identity");b->calls[kind]++;
    if(b->failed||amount>b->limits[kind]-b->used[kind]){b->failed=1;b->denials[kind]++;return 0;}
    if(kind==FT_COLOR_GLYPH_ENCODED_BYTES){check(!b->memory->record&&!b->memory->next_record,"no overlapping encoded record reservation");b->memory->next_record=amount;}
    if(kind==FT_COLOR_GLYPH_ALLOCATION_BYTES){check(!b->memory->precharged,"one budget reservation per backing allocation");b->memory->precharged=amount;}
    b->used[kind]+=amount;return 1;
}
static void reset(Budget*b,Source*s) {
    Memory*m=b->memory;if(m)check(!m->record&&!m->next_record&&!m->precharged,"last decode closed all allocation reservations");
    memset(b,0,sizeof(*b));b->memory=m;for(int k=0;k<3;k++)b->limits[k]=ULONG_MAX;
    s->record_reads=s->read_bytes=0;s->track=1;
}
static FT_Error load(FT_Face f,int metrics) {
    return FT_Load_Glyph(f,1,FT_LOAD_COLOR|FT_LOAD_IGNORE_TRANSFORM|FT_LOAD_IGNORE_GLOBAL_ADVANCE_WIDTH|
                            (metrics?FT_LOAD_BITMAP_METRICS_ONLY:0));
}
static void pixels(FT_Face f) {
    FT_Bitmap*b=&f->glyph->bitmap;check(b->buffer&&b->width==32&&b->rows==32&&b->pitch==128&&b->pixel_mode==FT_PIXEL_MODE_BGRA,"independent 32x32 BGRA raster");
    int valid=1;for(unsigned y=0;y<32;y++)for(unsigned x=0;x<32;x++) {
        const unsigned char*p=b->buffer+y*b->pitch+4*x;if(p[0]!=25||p[1]!=50||p[2]!=100||p[3]!=128)valid=0;
    }check(valid,"independent premultiplied PNG samples");
}
static void clear(FT_Face f) {
    FT_Glyph_Metrics metrics=f->glyph->metrics;
    check(!FT_GlyphSlot_Clear_Bitmap(f->glyph),"clear owned slot succeeds");
    check(!f->glyph->bitmap.buffer&&!f->glyph->bitmap.width&&!f->glyph->bitmap.rows,"clear unlinks raster immediately");
    check(!memcmp(&metrics,&f->glyph->metrics,sizeof(metrics)),"clear preserves glyph metrics");
    check(!FT_GlyphSlot_Clear_Bitmap(f->glyph),"clear idempotent");
}
int main(int argc,char**argv) {
    if(argc!=5&&argc!=6)return 2;
    Source source={0};source.record_bytes=strtoul(argv[2],NULL,10);source.start=strtoul(argv[3],NULL,10);
    FILE*in=fopen(argv[1],"rb");check(in!=NULL,"fixture opens");fseek(in,0,SEEK_END);long length=ftell(in);check(length>0&&length<40000000,"fixture bounded");rewind(in);
    source.data=malloc(length);check(source.data!=NULL,"fixture buffer");source.size=length;check(fread(source.data,1,length,in)==(size_t)length,"fixture complete");fclose(in);
    Memory memory={0};struct FT_MemoryRec_ manager={&memory,allocate,release,resize};
    FT_Library library;check(!FT_New_Library(&manager,&library),"custom allocator library");FT_Add_Default_Modules(library);
    FT_StreamRec stream={0};stream.size=source.size;stream.descriptor.pointer=&source;stream.read=read_stream;stream.close=close_stream;
    FT_Open_Args args={0};args.flags=FT_OPEN_STREAM;args.stream=&stream;FT_Face face;
    check(!FT_Open_Face(library,&args,0,&face),"stream face");check(!FT_Select_Size(face,0),"known fixed strike");check(FT_Get_Char_Index(face,'A')==1,"independent cmap A to glyph1");
    Budget budget={0};budget.memory=&memory;reset(&budget,&source);
    if(argc==6){budget.limits[0]=0;if(FT_Library_Set_Color_Glyph_Budget)FT_Library_Set_Color_Glyph_Budget(library,account,&budget);
        FT_Error error=load(face,0);printf("{\"budgetAvailable\":%s,\"error\":%d,\"recordReads\":%zu}\n",FT_Library_Set_Color_Glyph_Budget?"true":"false",error,source.record_reads);
        FT_Done_Face(face);FT_Done_Library(library);free(source.data);
        check(error!=0&&!source.record_reads,"original must reject before encoded record read");return 0;}
    check(FT_Library_Set_Color_Glyph_Budget&&FT_GlyphSlot_Clear_Bitmap,"real extension symbols linked");
    check(FT_Library_Set_Color_Glyph_Budget(NULL,account,&budget)!=0,"null library rejected");check(FT_GlyphSlot_Clear_Bitmap(NULL)!=0,"null slot rejected");
    check(!FT_Library_Set_Color_Glyph_Budget(library,account,&budget),"per-library callback set");
    check(!load(face,0),"normal raster with accounting");pixels(face);
    check(budget.used[0]==source.record_bytes&&budget.used[2]==1024&&source.record_reads>0,"record and sample amounts independent of source implementation");
    unsigned long cost=budget.used[1];check(cost>4096&&cost<1048576,"real PNG allocator overhead included");clear(face);size_t baseline=memory.live;
    for(int delta=-1;delta<=1;delta++) {
        reset(&budget,&source);budget.limits[0]=source.record_bytes+delta;FT_Error error=load(face,0);
        if(delta<0){check(error!=0&&budget.failed&&!source.record_reads,"encoded N-1 rejected before payload read");check(!budget.used[1]&&!budget.used[2],"encoded rejection starts no PNG work");}
        else{check(!error&&!budget.failed&&budget.used[0]==source.record_bytes,"encoded N and N+1 accepted");pixels(face);}
        clear(face);check(memory.live==baseline,"encoded cases release all temporary/slot memory");
    }
    for(int delta=-1;delta<=1;delta++) {
        reset(&budget,&source);budget.limits[2]=1024+delta;FT_Error error=load(face,0);
        if(delta<0)check(error!=0&&budget.failed&&!budget.used[2],"sample N-1 rejected before pixel decode");
        else{check(!error&&budget.used[2]==1024,"sample N and N+1 accepted");pixels(face);}
        clear(face);check(memory.live==baseline,"sample rejection recovers without leaked slot/workspace");
    }
    for(int delta=-1;delta<=1;delta++) {
        reset(&budget,&source);budget.limits[1]=cost+delta;FT_Error error=load(face,0);
        if(delta<0)check(error!=0&&budget.failed&&budget.used[1]<=cost-1,"allocation N-1 fails before exceeding controller limit");
        else{check(!error&&budget.used[1]==cost,"allocation N and N+1 preserve measured request traffic");pixels(face);}
        clear(face);check(memory.live==baseline,"PNG longjmp/allocation denial fully cleans resources");
    }
    reset(&budget,&source);budget.limits[0]=2*source.record_bytes;
    check(!load(face,0),"cumulative encoded first");clear(face);check(!load(face,0),"cumulative encoded exact second");clear(face);
    source.record_reads=0;check(load(face,0)!=0&&budget.used[0]==2*source.record_bytes&&!source.record_reads,"third valid record denied before read");clear(face);
    reset(&budget,&source);budget.limits[2]=2048;
    check(!load(face,0),"cumulative pixels first");clear(face);check(!load(face,0),"cumulative pixels exact second");clear(face);
    check(load(face,0)!=0&&budget.used[2]==2048,"third valid PNG denied by cumulative sample work");clear(face);
    reset(&budget,&source);check(!load(face,1)&&!budget.used[2]&&!face->glyph->bitmap.buffer,"metrics-only reads no sample pixels or retained raster");clear(face);
    reset(&budget,&source);budget.limits[1]=0;check(load(face,0)!=0&&budget.failed&&budget.used[1]==0,"zero allocation allowance stops before backing PNG/output allocation");clear(face);
    if(strcmp(argv[4],"sbix"))check(!budget.calls[2],"CBDT allocation denied before reaching PNG sample work");
    reset(&budget,&source);check(!load(face,0),"retry after every quota kind");pixels(face);clear(face);
    unsigned char borrowed_bytes[8]={17,19,23,29,31,37,41,43};FT_GlyphSlot borrowed;
    check(!FT_New_GlyphSlot(face,&borrowed),"extra borrowed slot");FT_Bitmap_Init(&borrowed->bitmap);borrowed->bitmap.buffer=borrowed_bytes;borrowed->bitmap.width=2;borrowed->bitmap.rows=1;borrowed->bitmap.pitch=8;borrowed->bitmap.pixel_mode=FT_PIXEL_MODE_BGRA;
    check(!FT_GlyphSlot_Clear_Bitmap(borrowed)&&borrowed_bytes[0]==17&&!borrowed->bitmap.buffer,"borrowed pixels unlinked without freeing caller memory");FT_Done_GlyphSlot(borrowed);
    reset(&budget,&source);budget.limits[0]=budget.limits[1]=budget.limits[2]=0;check(!FT_Library_Set_Color_Glyph_Budget(library,NULL,&budget),"disable callback");check(!load(face,0)&&!budget.failed,"no-callback original behavior");pixels(face);clear(face);
    check(!FT_Done_Face(face),"face done");check(!FT_Done_Library(library),"library done");check(!memory.live&&!memory.head&&source.closed==1,"all owned memory and stream released once");free(source.data);
    printf("{\"passed\":true,\"checks\":%zu,\"format\":\"%s\",\"recordBytes\":%zu,\"allocationCost\":%lu,\"peakNativeBytes\":%zu,\"maxNativeRequest\":%zu,\"prechargedColorAllocations\":%zu,\"scope\":\"actual FreeType stream,PNG allocation and decode hooks;independent controller and sample expectations;not app rendering\"}\n",checks,argv[4],source.record_bytes,cost,memory.peak,memory.max_request,memory.matched_color_requests);
    return 0;
}
