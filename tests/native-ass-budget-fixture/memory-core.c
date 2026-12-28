#include "ass_color_memory.h"
#include "ass_utils.h"
#include <stdatomic.h>
#include <pthread.h>
#include <sched.h>

static unsigned checks;
static void check(bool ok,const char *name) {
    if(!ok){fprintf(stderr,"FAIL %s\n",name);exit(1);}checks++;
}
typedef struct {ASS_ColorMemory *memory;atomic_bool start;atomic_size_t accepted,errors;} Workers;
static void *work(void *arg) {
    Workers*w=arg;while(!atomic_load(&w->start))sched_yield();
    for(unsigned n=0;n<4000;n++)if(ass_color_memory_reserve(w->memory,64)) {
        if(ass_color_memory_bytes(w->memory)>256||ass_color_memory_allocations(w->memory)>4)atomic_fetch_add(&w->errors,1);
        atomic_fetch_add(&w->accepted,1);ass_color_memory_release(w->memory,64);
    }
    ass_color_memory_unref(w->memory);return NULL;
}
int main(void) {
    check(sizeof(void*)==8,"64-bit target and host fixture");
    check(!ass_color_memory_reserve(NULL,1),"no invalid owner reservation");
    check(ASS_COLOR_LIVE_BYTES==268435456&&ASS_COLOR_LIVE_ALLOCATIONS==100000,"independent live byte and allocation defaults");
    ASS_ColorMemory*m=ass_color_memory_create(268435456,100000);check(m!=NULL,"default owner created");
    check(ass_color_memory_reserve(m,268435455),"live byte N-1");check(ass_color_memory_reserve(m,1),"live byte N");
    check(!ass_color_memory_reserve(m,1),"live byte N+1 rejected");
    check(ass_color_memory_bytes(m)==268435456&&ass_color_memory_peak(m)==268435456&&ass_color_memory_allocations(m)==2,"failed byte reservation rolls back allocation count");
    ass_color_memory_release(m,268435455);ass_color_memory_release(m,1);
    bool valid=true;for(size_t n=0;n<100000;n++)if(!ass_color_memory_reserve(m,0))valid=false;
    check(valid,"live allocation count N with zero-byte reservations");check(!ass_color_memory_reserve(m,0),"live allocation count N+1 denied");
    for(size_t n=0;n<100000;n++)ass_color_memory_release(m,0);
    check(!ass_color_memory_bytes(m)&&!ass_color_memory_allocations(m)&&ass_color_memory_references(m)==1,"all reservations release exactly once");ass_color_memory_unref(m);
    for(int delta=-1;delta<=1;delta++) {
        m=ass_color_memory_create(119+delta,2);void*p=ass_color_aligned_alloc(m,32,64,true);
        if(delta<0)check(!p&&!ass_color_memory_bytes(m)&&ass_color_memory_references(m)==1,"actual allocation denied below 119-byte physical reservation");
        else {
            check(p&&((uintptr_t)p&31)==0&&ass_color_memory_bytes(m)==119,"actual payload and all header/alignment bytes reserved");
            bool zero=true;for(unsigned n=0;n<64;n++)if(((unsigned char*)p)[n])zero=false;
            check(zero&&ass_color_allocation_owner(p)==m,"zero payload and allocation-local ownership");
            memset(p,0x5a,64);ass_aligned_free(p);
            check(!ass_color_memory_bytes(m)&&!ass_color_memory_allocations(m)&&ass_color_memory_references(m)==1,"tagged free restores owner counters");
        }
        ass_color_memory_unref(m);
    }
    m=ass_color_memory_create(119,1);void*p=ass_color_aligned_alloc(m,32,64,false);
    check(p!=NULL&&!ass_color_aligned_alloc(m,32,1,false),"second color allocation rejected while first remains owned");
    ass_aligned_free(p);p=ass_color_aligned_alloc(m,32,64,false);check(p!=NULL,"release permits exact same request to recover");ass_aligned_free(p);ass_color_memory_unref(m);
    m=ass_color_memory_create(SIZE_MAX,2);
    check(!ass_color_aligned_alloc(m,32,SIZE_MAX,false)&&!ass_color_memory_bytes(m),"metadata overflow rejected before reservation");
    check(!ass_color_aligned_alloc(m,0,1,false)&&!ass_color_aligned_alloc(m,3,1,false),"invalid alignment does not reserve");ass_color_memory_unref(m);
    m=ass_color_memory_create(1000,2);void*a=ass_color_aligned_alloc(m,16,80,false);void*b=ass_color_aligned_alloc(m,64,80,false);
    check(a&&b&&ass_color_memory_references(m)==3,"two pixel allocations retain independent owner references");
    ass_color_memory_unref(m);memset(a,17,80);memset(b,19,80);
    check(ass_color_memory_references(m)==2&&ass_color_allocation_owner(b)==m,"buffers survive renderer/root reference release");
    ass_aligned_free(a);check(ass_color_memory_references(m)==1&&((unsigned char*)b)[79]==19,"last held buffer stays valid");ass_aligned_free(b);
    p=ass_aligned_alloc(32,64,true);check(p&&!ass_color_allocation_owner(p)&&!((uintptr_t)p&31),"ordinary aligned allocation remains untracked");ass_aligned_free(p);ass_aligned_free(NULL);
    Workers workers={.memory=ass_color_memory_create(256,4)};atomic_init(&workers.start,false);atomic_init(&workers.accepted,0);atomic_init(&workers.errors,0);
    pthread_t threads[8];ass_color_memory_ref(workers.memory); /* observer survives root close */
    for(unsigned n=0;n<8;n++){ass_color_memory_ref(workers.memory);check(!pthread_create(&threads[n],NULL,work,&workers),"worker start");}
    ass_color_memory_unref(workers.memory);atomic_store(&workers.start,true);
    for(unsigned n=0;n<8;n++)check(!pthread_join(threads[n],NULL),"worker joined");
    check(atomic_load(&workers.accepted)>0&&!atomic_load(&workers.errors),"concurrent reservations stay inside both limits");
    check(!ass_color_memory_bytes(workers.memory)&&!ass_color_memory_allocations(workers.memory)&&ass_color_memory_references(workers.memory)==1,"thread completion leaves only observer reference");
    check(ass_color_memory_peak(workers.memory)<=256,"concurrent peak never exceeds limit");ass_color_memory_unref(workers.memory);
    printf("%u ASS live color memory checks passed. Real allocator and independent owner with eight threads.\n",checks);return 0;
}
