// SPDX-License-Identifier: GPL-2.0-or-later
import GdkPixbuf from 'gi://GdkPixbuf';
import GLib from 'gi://GLib';
import {choose,grade,tones} from './palette.js';


const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
const luma=(r,g,b)=>(54*r+183*g+19*b)/256;
const range=rgb=>Math.max(...rgb)-Math.min(...rgb);
const distance=(a,i,c)=>Math.max(Math.abs(a[i]-c[0]),Math.abs(a[i+1]-c[1]),Math.abs(a[i+2]-c[2]));
const median=a=>a.sort((x,y)=>x-y)[a.length>>1];

// Look for near-constant paint around the silhouette, not inside the mark.
// Test angular spread so that a single large wedge cannot stand in for a disk.
export function rim(a) {
    const {data,row,n,w,h,cx,cy,radius,threshold}=a;
    const offsets=[],sectors=[];
    const bins=new Map();
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const u=x+.5-cx,v=y+.5-cy;
        const d=(u*u+v*v)/(radius*radius);
        const i=y*row+x*n;
        if(d<.635||d>.913||data[i+3]<threshold)continue;
        const key=(data[i]>>3)*1024+(data[i+1]>>3)*32+(data[i+2]>>3);
        bins.set(key,(bins.get(key)??0)+1);
        offsets.push(i);
        sectors.push(Math.floor((Math.atan2(v,u)/Math.PI+1)*16)%32);
    }
    if(offsets.length<24)return null;
    const [key]=[...bins].sort((a,b)=>b[1]-a[1])[0];
    const initial=[key>>10,(key>>5)&31,key&31].map(c=>8*c+4);
    const sample=offsets.filter(i=>distance(data,i,initial)<=12);
    if(sample.length<.48*offsets.length)return null;
    const rgb=[0,1,2].map(k=>median(sample.map(i=>data[i+k])));
    const slices=new Set();
    let exact=0;
    for(let j=0;j<offsets.length;j++){
        if(distance(data,offsets[j],rgb)>6)continue;
        exact++;
        slices.add(sectors[j]);
    }
    if(slices.size<21||exact<offsets.length*.54)return null;
    // Detect a second shade of the same background at the edge. Distinct
    // shades must occupy multiple sectors, not just one piece of artwork.
    const shadows=offsets.filter(i=>{
        const d=distance(data,i,rgb);
        if(d<12||d>42)return false;
        const diff=rgb.map((v,k)=>data[i+k]-v);
        return range(diff)<12 && Math.max(...diff)<-6;
    });
    const shade=shadows.length>offsets.length*.09?
        [0,1,2].map(k=>median(shadows.map(i=>data[i+k]))):null;
    return {rgb,shade,support:exact/offsets.length};
}

// Flood from the rim. Isolated islands that happen to match the background
// (e.g. eyes, text counters and white badges) must not be recolored.
function matte(pic,a,field) {
    const {width:w,height:h}=pic;
    const data=pic.get_pixels(),row=pic.get_rowstride();
    const matte=new Uint8Array(w*h),queue=new Int32Array(w*h);
    const {rgb,shade}=field;
    const threshold=range(rgb)<35?5:8;
    let count=0,opaque=0;
    const chromatic=range(rgb)>48;
    const isPaper=i=>distance(data,i,rgb)<=threshold||
        (shade&&distance(data,i,shade)<=6);
    const cx=a.cx*w/a.w,cy=a.cy*h/a.h,radius=a.radius*w/a.w;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*row+x*4,p=y*w+x;
        if(!data[i+3])continue;
        if(data[i+3]>=a.threshold)opaque++;
        if(!isPaper(i))continue;
        if(!chromatic&&(x+.5-cx)**2+(y+.5-cy)**2<.67*radius*radius)continue;
        matte[p]=255;queue[count++]=p;
    }
    const deltas=[-1,1,-w,w];
    for(let j=0;j<count;j++){
        const p=queue[j];
        for(const d of deltas){
            const q=p+d;
            if(q<0||q>=w*h||matte[q]||(d===1&&q%w===0)||(d===-1&&p%w===0))continue;
            const i=(q%w)*4+Math.floor(q/w)*row;
            if(!data[i+3]||!isPaper(i))continue;
            matte[q]=255;queue[count++]=q;
        }
    }
    if(count<opaque*.145||count>opaque*.985)return null;
    const edges=[];
    const shadow=new Uint8Array(w*h);
    if(shade)for(let j=0;j<count;j++){
        const p=queue[j],i=p%w*4+Math.floor(p/w)*row;
        if(distance(data,i,shade)<distance(data,i,rgb))shadow[p]=1;
    }
    // Flat ink is not an antialiasing fringe, even when an oblique ray
    // points into another, darker piece of the logo. Protect actual colors
    // that recur in the interior of a flat region, not merely common colors.
    const ink=new Set();
    const keyAt=i=>(data[i]<<16)|(data[i+1]<<8)|data[i+2];
    for(let y=1;y<h-1;y++)for(let x=1;x<w-1;x++){
        const p=y*w+x,i=y*row+x*4;
        if(matte[p]||data[i+3]<a.threshold)continue;
        const key=keyAt(i);
        if(key===keyAt(i+4)&&key===keyAt(i-4)&&key===keyAt(i-row)&&key===keyAt(i+row))
            ink.add(key);
    }
    const scan=Math.max(3,Math.round(radius*.064));
    const dirs=[[-1,0],[1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
    // Estimate the old paint contribution in antialiased pixels. Track
    // transitions in eight directions, not only along horizontal scanlines.
    for(let j=0;j<count;j++){
        const p=queue[j],x=p%w,y=Math.floor(p/w);
        const ground=shadow[p]?shade:rgb;
        if(x>0&&x+1<w&&y>0&&y+1<h&&matte[p+1]===255&&matte[p-1]===255&&
            matte[p+w]===255&&matte[p-w]===255)continue;
        for(const [dx,dy] of dirs){
            if(x+dx<0||x+dx>=w||y+dy<0||y+dy>=h)continue;
            const q=p+dx+dy*w;
            if(matte[q]===255)continue;
            const step=4*dx+dy*row;
            const i=4*(x+dx)+(y+dy)*row;
            if(data[i+3]<a.threshold)continue;
            let last=i;
            for(let t=2;t<=scan+1;t++){
                const xx=x+dx*t,yy=y+dy*t;
                if(xx<0||xx>=w||yy<0||yy>=h)break;
                const k=last+step;
                if(ink.has(keyAt(last))||data[k+3]<a.threshold||distance(data,k,ground)-distance(data,last,ground)<2)break;
                last=k;
            }
            edges.push(data[last],data[last+1],data[last+2]);
            if(last===i)continue;
            const vr=data[last]-ground[0],vg=data[last+1]-ground[1],vb=data[last+2]-ground[2];
            const den=vr*vr+vg*vg+vb*vb;
            if(den<400)continue;
            for(let l=i,k=q;l!==last;l+=step,k+=dx+dy*w){
                const r=data[l]-ground[0],g=data[l+1]-ground[1],b=data[l+2]-ground[2];
                const t=(r*vr+g*vg+b*vb)/den;
                if(t<=0||t>=1||Math.max(Math.abs(r-t*vr),Math.abs(g-t*vg),Math.abs(b-t*vb))>7)break;
                const alpha=clamp(Math.round((1-t)*255),1,254);
                if(matte[k]<alpha){matte[k]=alpha;shadow[k]=shadow[p];}
            }
        }
    }
    const coverage=matte.slice();
    // Fill subpixel gaps where a downsampled edge lies oblique to all rays.
    for(let y=1;y+1<h;y++)for(let x=1;x+1<w;x++){
        const p=y*w+x;
        if(matte[p]===255)continue;
        const i=y*row+4*x;
        if(!data[i+3]||ink.has(keyAt(i)))continue;
        let sum=0;
        for(const d of deltas)sum+=coverage[p+d];
        if(!sum)continue;
        const ground=shadow[p]?shade:rgb;
        let weight=1;
        for(let c=0;c<3;c++){
            const v=data[i+c],b=ground[c];
            if(v!==b)weight=Math.min(weight,v>b?(255-v)/(255-b):v/b);
        }
        const avg=sum/4;
        if(avg>matte[p]+18&&weight>.06)matte[p]=Math.max(matte[p],Math.min(avg,255*weight));
    }
    return edges.length<24?null:{matte,shadow,edges,count};
}

function contrastChoice(edges,rgb,accent) {
    const t=tones(accent);
    const colors=[t.paper,t.mist,t.soft,t.accent,t.ink,t.edge];
    let whites = 0, colorful = 0;
    for (let j = 0; j < edges.length; j += 3) {
        const lo = Math.min(edges[j], edges[j+1], edges[j+2]);
        if (lo > 225)
            whites++;
        if (Math.max(edges[j], edges[j+1], edges[j+2]) - lo > 75)
            colorful++;
    }
    const vividMark = colorful * 3 > edges.length * .32 && range(rgb) < 48;
    const lightInk=whites*3>edges.length*.32;
    const old=luma(...rgb);
    let target,top=-Infinity;
    // Prefer a light surface when the contour can stand on its own.
    // White edge details and low-contrast marks still need a darker plate.
    const ideal = old > 174 || (old < 90 && !lightInk) ? 0 : 3;
    for(const [index,color] of colors.entries()){
        // Avoid putting a second saturated color under a colorful mark.
        if (vividMark && index !== 0 && index !== colors.length - 1)
            continue;
        const tone=luma(...color);
        let score=0;
        for(let j=0;j<edges.length;j+=3){
            const y=luma(edges[j],edges[j+1],edges[j+2]);
            const gap=Math.abs(y-tone)*.72+distance(edges,j,color)*.28;
            const prior=Math.abs(y-old)*.72+distance(edges,j,rgb)*.28;
            score+=Math.min(gap,96)-Math.max(0,Math.min(78,prior*.75)-gap)*3;
        }
        score=3*score/edges.length-Math.abs(index-ideal)*10-((tone>155)===(old>155)?0:5);
        if(lightInk&&old<180&&tone>127)continue;
        if(range(rgb)>45&&old>90&&old<170&&tone>170)continue;
        if(score>top){target=color;top=score;}
    }
    return target;
}
function image(pic,data) {
    return GdkPixbuf.Pixbuf.new_from_bytes(new GLib.Bytes(data),GdkPixbuf.Colorspace.RGB,true,8,
        pic.width,pic.height,pic.get_rowstride());
}
function knownMatte(ink) {
    const {width:w,height:h}=ink, data=ink.get_pixels(), row=ink.get_rowstride();
    const matte=new Uint8Array(w*h),edges=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*row+x*4;
        const alpha=data[i+3];
        matte[y*w+x]=255-alpha;
        if(alpha>96&&(x===0||x===w-1||y===0||y===h-1||data[i-1]<96||
            data[i+7]<96||data[i+3-row]<96||data[i+3+row]<96))
            edges.push(data[i],data[i+1],data[i+2]);
    }
    return {matte,edges,shadow:new Uint8Array(w*h)};
}
export function recolor(base,accent,protectedGroup,layers,a) {
    const decision=choose(a,accent,protectedGroup);
    if(decision.table)return {pic:image(base,grade(base,decision)),kind:'full',decision};
    const field=layers.ink?{rgb:layers.plan.color}:rim(a);
    const skip={pic:base,kind:'keep',decision,field};
    if(!accent||!field||protectedGroup&&range(field.rgb)>50)return skip;
    if(!layers.ink) {
        // Sparse rings have no solid backing. A photo or a gradient tile
        // without an independent matte should not be segmented as flat paint.
        if(a.fill<.66||layers.plan?.action==='crop')return skip;
        const bg=layers.plan?.bg;
        if(bg&&[...bg.dx,...bg.dy].some(v=>Math.abs(v)*a.radius>3))return skip;
    }
    const mask=layers.ink?knownMatte(layers.ink):matte(base,a,field);
    if(!mask||!mask.edges.length)return skip;
    const color=contrastChoice(mask.edges,field.rgb,accent);
    if(!color)return skip;
    // For a layer with known transparency, recompose directly onto the new
    // plate rather than deriving the new ink from quantized, premixed pixels.
    if(layers.ink){
        const pic=base.copy(),w=pic.width,h=pic.height;
        pic.fill((color[0]*0x1000000+color[1]*0x10000+color[2]*256+255)>>>0);
        layers.ink.composite(pic,0,0,w,h,0,0,1,1,2,255);
        const bytes=pic.get_pixels(),source=base.get_pixels();
        for(let i=3;i<bytes.length;i+=4)bytes[i]=source[i];
        return {pic:image(base,bytes),kind:'background',decision,field,mask,color};
    }
    const darkShade=color.map(c=>Math.round(c*.82));
    const result=base.get_pixels().slice(),row=base.get_rowstride();
    const {width:w,height:h}=base;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const weight=mask.matte[y*w+x]/255;
        if(weight===0)continue;
        const i=y*row+x*4;
        const depth=mask.shadow[y*w+x];
        const prev=depth?field.shade:field.rgb;
        const next=depth?darkShade:color;
        for(let k=0;k<3;k++)result[i+k]=clamp(Math.round(result[i+k]+weight*(next[k]-prev[k])),0,255);
    }
    return {pic:image(base,result),kind:'background',decision,field,mask,color};
}
