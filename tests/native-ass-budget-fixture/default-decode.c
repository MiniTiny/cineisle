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
static unsigned expected_width,expected_height;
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
    if(bytes<=0||(size_t)bytes>41943040||(size_t)bytes>67108864-m->live)return NULL;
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
    FT_Bitmap*b=&f->glyph->bitmap;check(b->buffer&&b->width==expected_width&&b->rows==expected_height&&b->pitch==4*(int)expected_width&&b->pixel_mode==FT_PIXEL_MODE_BGRA,"independent generated dimensions and BGRA raster");
    int valid=1;for(unsigned y=0;y<expected_height;y++)for(unsigned x=0;x<expected_width;x++) {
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

int main(int argc,char**argv)
{
    if(argc!=8)return 2;
    int kind=!strcmp(argv[7],"encoded")?0:!strcmp(argv[7],"allocation")?1:2;
    expected_width=strtoul(argv[5],NULL,10);expected_height=strtoul(argv[6],NULL,10);
    check(expected_width&&expected_height&&expected_width<=4096&&expected_height<=4096,"bounded independent sample expectation");
    Source source={0};source.record_bytes=strtoul(argv[2],NULL,10);source.start=strtoul(argv[3],NULL,10);
    FILE*in=fopen(argv[1],"rb");check(in!=NULL,"generated fixture opens");
    fseek(in,0,SEEK_END);long length=ftell(in);check(length>0&&length<40000000,"fixture bounded");rewind(in);
    source.data=malloc(length);check(source.data!=NULL,"fixture buffer");source.size=length;
    check(fread(source.data,1,length,in)==(size_t)length,"fixture complete");fclose(in);
    Memory memory={0};struct FT_MemoryRec_ manager={&memory,allocate,release,resize};
    FT_Library library;check(!FT_New_Library(&manager,&library),"actual FreeType custom allocator library");FT_Add_Default_Modules(library);
    FT_StreamRec stream={0};stream.size=source.size;stream.descriptor.pointer=&source;stream.read=read_stream;stream.close=close_stream;
    FT_Open_Args args={0};args.flags=FT_OPEN_STREAM;args.stream=&stream;FT_Face face;
    check(!FT_Open_Face(library,&args,0,&face),"generated actual font opens");
    check(!FT_Select_Size(face,0),"select fixed strike");check(FT_Get_Char_Index(face,'A')==1,"independent cmap selects glyph1");
    Budget budget={0};budget.memory=&memory;reset(&budget,&source);
    check(FT_Library_Set_Color_Glyph_Budget&&FT_GlyphSlot_Clear_Bitmap,"current extension symbols exist");
    check(!FT_Library_Set_Color_Glyph_Budget(library,account,&budget),"bind per-library real hooks");
    check(!load(face,0),"positive raster control before default stress");pixels(face);clear(face);
    size_t baseline=memory.live;unsigned long allocation_cost=budget.used[1];
    reset(&budget,&source);
    const unsigned long limit=kind==2?33177600UL:134217728UL;
    budget.limits[kind]=limit;size_t accepted=0;FT_Error error=0;
    for(size_t n=0;n<10000;n++){
        source.record_reads=0;
        error=load(face,kind==0); // Encoded reads also occur on metrics-only shaping.
        if(error)break;
        accepted++;
        if(kind!=0)pixels(face);
        clear(face);
        check(memory.live==baseline,"every accepted load releases all per-record and slot allocations");
    }
    check(error!=0&&budget.failed&&budget.denials[kind]>0,"actual production default eventually refuses stage");
    check(budget.used[kind]<=limit,"production default never exceeded");
    if(kind==0){
        check(source.record_bytes==33554432&&accepted==4&&budget.used[0]==134217728,
              "four real32MiB records exactly consume production128MiB allowance");
        check(source.record_reads==0,"fifth encoded record refused before stream read");
    }else if(kind==1){
        check(accepted>0&&budget.used[1]>limit-allocation_cost,"real allocation traffic approaches default without overflow");
        check(!budget.denials[0]&&!budget.denials[2],"allocation stress isolates other resource ceilings");
    }else{
        size_t per_load=(size_t)expected_width*expected_height;
        check(accepted==limit/per_load&&budget.used[2]==accepted*per_load,"actual decoded rasters consume expected cumulative production sample count");
        check(!budget.denials[0]&&!budget.denials[1],"sample stress isolates other resource ceilings");
    }
    clear(face);check(memory.live==baseline,"failed default stress unwinds every temporary allocation");
    unsigned long used=budget.used[kind],denials=budget.denials[kind];
    source.record_reads=0;check(load(face,0)!=0&&source.record_reads==0,"failed frame remains sticky before later record read");clear(face);
    reset(&budget,&source);check(!load(face,0),"same face recovers after next-frame reset");pixels(face);clear(face);
    check(memory.live==baseline,"recovery leaves no retained decoded raster");
    check(!FT_Done_Face(face)&&!FT_Done_Library(library),"all library ownership released");
    check(!memory.live&&!memory.head&&source.closed==1,"stream closed once and no managed allocation survives");free(source.data);
    printf("{\"passed\":true,\"checks\":%zu,\"format\":\"%s\",\"stage\":\"%s\",\"defaultLimit\":%lu,\"used\":%lu,\"acceptedLoads\":%zu,\"denials\":%lu,\"peakManagedBytes\":%zu,\"maxManagedRequest\":%zu,\"prechargedColorAllocations\":%zu,\"scope\":\"actual FreeType default threshold traffic and recovery;independent controller;not whole process RSS or app playback\"}\n",
           checks,argv[4],argv[7],limit,used,accepted,denials,memory.peak,memory.max_request,memory.matched_color_requests);
    return 0;
}
