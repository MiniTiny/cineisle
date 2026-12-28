/* Compile the actual patched private budget header, not a model of it. */
#include "ass_color_budget.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>

static unsigned checks;
static void check(bool ok, const char *name)
{
    if (!ok) { fprintf(stderr, "FAIL %s\n", name); exit(1); }
    checks++;
}

int main(void)
{
    ASS_ColorBudget a, b;
    ass_color_budget_init(&a);
    ass_color_budget_init(&b);
    check(a.allocation_limit == 134217728, "independent 128 MiB color frame default");
    check(!a.allocation_bytes && !a.active && !a.failed, "initially inactive");
    check(ass_color_budget_charge(NULL, SIZE_MAX), "unbudgeted engine unchanged");
    check(ass_color_budget_charge(&a, SIZE_MAX), "ordinary masks bypass color quota");
    check(!a.allocation_bytes && !a.failed, "inactive requests not charged");
    bool outer = ass_color_budget_enter(&a);
    check(!outer && a.active, "enter color scope");
    check(ass_color_budget_charge(&a, 134217727), "N-1");
    check(a.allocation_bytes == 134217727, "N-1 exact counter");
    check(ass_color_budget_charge(&a, 1), "N");
    check(!ass_color_budget_charge(&a, 1), "N+1");
    check(a.failed && a.allocation_bytes == 134217728, "denial leaves counter bounded");
    check(!ass_color_budget_charge(&a, 0), "failure sticky in same color frame");
    ass_color_budget_leave(&a, outer);
    check(!a.active && ass_color_budget_charge(&a, SIZE_MAX), "mask scope restored after failure");
    check(!b.failed && !b.allocation_bytes, "different renderer isolated");
    ass_color_budget_begin(&a);
    check(!a.active && !a.failed && !a.allocation_bytes, "new frame resets transient state");
    check(a.allocation_limit == 134217728, "reset preserves policy");
    outer = ass_color_budget_enter(&a);
    bool inner = ass_color_budget_enter(&a);
    check(!outer && inner, "nested scope records previous state");
    ass_color_budget_leave(&a, inner);
    check(a.active && ass_color_budget_charge(&a, 32), "nested leave keeps outer accounting");
    ass_color_budget_leave(&a, outer);
    check(!a.active && a.allocation_bytes == 32, "outer leave restores mask path");
    a.allocation_limit = 63;
    ass_color_budget_begin(&a);
    ass_color_budget_enter(&a);
    check(ass_color_budget_charge(&a, 32), "first partial request");
    check(ass_color_budget_charge(&a, 31), "cumulative exact limit");
    check(!ass_color_budget_charge(&a, 1) && a.allocation_bytes == 63, "cumulative overrun denied");
    ass_color_budget_begin(&a);
    check(a.allocation_limit == 63, "new frame retains diagnostic limit");
    ass_color_budget_enter(&a);
    check(!ass_color_budget_charge(&a, SIZE_MAX), "size overflow rejected before addition");
    check(a.allocation_bytes == 0, "overflow leaves counter unchanged");
    ass_color_budget_begin(&a);
    a.allocation_limit = 0;
    ass_color_budget_enter(&a);
    check(ass_color_budget_charge(&a, 0), "zero amount at zero limit");
    check(!ass_color_budget_charge(&a, 1), "first byte denied at zero limit");
    ass_color_budget_init(&a);
    check(a.encoded_limit == 134217728, "independent encoded-record byte policy");
    check(a.decode_allocation_limit == 134217728, "independent FT/PNG allocation policy");
    check(a.decoded_pixel_limit == 33177600, "independent sixteen full-HD decode sample policy");
    for (unsigned kind = 0; kind < 3; kind++) {
        ass_color_budget_begin(&a);
        size_t *used = kind == 0 ? &a.encoded_bytes : kind == 1 ? &a.decode_allocation_bytes : &a.decoded_pixels;
        size_t limit = kind == 2 ? 33177600 : 134217728;
        check(ass_color_budget_reserve(&a, used, limit, limit - 1), "stage N-1");
        check(ass_color_budget_reserve(&a, used, limit, 1), "stage N");
        check(!ass_color_budget_reserve(&a, used, limit, 1), "stage N+1");
        check(a.failed && *used == limit && a.allocation_bytes == 0, "stage rejection cannot overflow or consume ASS allocation counter");
        ass_color_budget_end(&a);
        check(!a.in_frame && !a.active && a.failed, "frame end stops accounting and retains failure for caller");
        ass_color_budget_begin(&a);
        check(a.in_frame && !a.failed && !a.encoded_bytes && !a.decode_allocation_bytes && !a.decoded_pixels, "new frame clears all transient stage counters");
    }
    check(b.encoded_limit == 134217728 && b.decoded_pixel_limit == 33177600 && !b.failed, "stage failure isolated from peer renderer");
    ass_color_budget_init(&a);
    check(a.geometry_limit==67108864, "independent geometry byte default");
    check(a.work_limit==265420800, "independent work unit default");
    check(a.image_limit==100000, "independent image count default");
    for(unsigned kind=0;kind<3;kind++) {
        ass_color_budget_begin(&a);ass_color_budget_enter(&a);
        size_t limit=kind==0?67108864:kind==1?265420800:100000;
        bool ok;
        if(kind==0)ok=ass_color_budget_geometry(&a,limit-1)&&ass_color_budget_geometry(&a,1)&&!ass_color_budget_geometry(&a,1);
        else if(kind==1)ok=ass_color_budget_work(&a,limit-1,1)&&ass_color_budget_work(&a,1,1)&&!ass_color_budget_work(&a,1,1);
        else {a.images=limit-1;ok=ass_color_budget_image(&a)&&!ass_color_budget_image(&a);}
        check(ok&&a.failed, "work stage independent N-1/N/N+1 boundary");
        check(!a.allocation_bytes&&!a.encoded_bytes&&!a.decode_allocation_bytes&&!a.decoded_pixels, "geometry/work failure isolated from existing counters");
        ass_color_budget_begin(&a);
        check(!a.failed&&!a.geometry_bytes&&!a.work_units&&!a.images,"new frame resets all work counters");
        check(ass_color_budget_work(&a,SIZE_MAX,SIZE_MAX),"ordinary masks bypass work multiplication");
        ass_color_budget_enter(&a);
        check(!ass_color_budget_work(&a,SIZE_MAX,2)&&!a.work_units,"multiplication overflow denied without charge");
        ass_color_budget_begin(&a);ass_color_budget_enter(&a);
        check(ass_color_budget_work(&a,0,SIZE_MAX),"zero work product accepted");
    }
    check(!b.failed&&!b.geometry_bytes&&!b.work_units&&!b.images,"work stage peer remains isolated");
    printf("%u ASS color budget checks passed. Actual bitmap allocation and frame ownership require native execution.\n", checks);
    return 0;
}
