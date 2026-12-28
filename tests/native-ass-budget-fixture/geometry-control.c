#include "config.h"
#include "ass_compat.h"
#include "ass_outline.h"
#include <stdio.h>
/* The original outline entry point and layout are identical on both sides.
 * No old renderer/private budget structure is read using the new layout. */
extern bool ass_outline_alloc_budgeted(ASS_Outline *,size_t,size_t,ASS_ColorBudget *) __attribute__((weak));
int main(void)
{
    ASS_Outline positive={0},limited={0};
    bool visible=ass_outline_alloc(&positive,4,4);
    if(!visible)return 97;
    ass_outline_add_rect(&positive,0,0,128,128);
    bool rectangle=positive.n_points==4&&positive.n_segments==4;
    ass_outline_free(&positive);
    ASS_ColorBudget b;ass_color_budget_init(&b);b.geometry_limit=0;
    ass_color_budget_begin(&b);ass_color_budget_enter(&b);
    bool available=ass_outline_alloc_budgeted!=NULL;
    bool accepted=available?ass_outline_alloc_budgeted(&limited,4,4,&b):ass_outline_alloc(&limited,4,4);
    ass_outline_free(&limited);
    printf("{\"positiveGeometry\":%s,\"available\":%s,\"rejected\":%s,\"failed\":%s}\n",
        rectangle?"true":"false",available?"true":"false",!accepted?"true":"false",b.failed?"true":"false");
    return rectangle&&!accepted&&b.failed?0:96;
}
