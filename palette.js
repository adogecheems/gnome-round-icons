// SPDX-License-Identifier: GPL-2.0-or-later
// Gather a compact color signature, independent of icon names or sizes.
const clamp=(x,a,b)=>Math.max(a,Math.min(x,b));
const tone=(r,g,b)=>(54*r+183*g+19*b)>>8;
function hue(r,g,b,d,hi) {
    return ((hi===r?(g-b)/d:hi===g?2+(b-r)/d:4+(r-g)/d)+6)%6;
}
export function signature(a) {
    const {data,row,w,h,n,threshold,cx,cy,radius}=a;
    const hist = new Uint16Array(24), colors = new Set(), brightness = new Uint16Array(256);
    let count=0,sat=0,rim=0,light=0,dark=0;
    const ring=[];
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=y*row+x*n;
        if(n===4&&data[i+3]<threshold)continue;
        const r=data[i],g=data[i+1],b=data[i+2];
        const hi=Math.max(r,g,b),lo=Math.min(r,g,b),d=hi-lo,v=tone(r,g,b);
        count++;
        colors.add((r>>4)*256+(g>>4)*16+(b>>4));
        brightness[v]++;
        const dist=((x+.5-cx)**2+(y+.5-cy)**2)/(radius*radius);
        if(dist>.58&&dist<.90){ring.push(v);if(d>48)rim++;}
        if(d>48){hist[Math.round(hue(r,g,b,d,hi)*4)%24]++;sat++;}
        if(lo>225)light++;
        if(hi<68)dark++;
    }
    let local=0,index=0;
    for(let i=0;i<24;i++){
        let here=0;
        for(let k=-2;k<=2;k++)here+=hist[(i+k+24)%24];
        if(here>local){local=here;index=i;}
    }
    const mid=ring.length?Uint8Array.from(ring).sort()[ring.length>>1]:128;
    let variations=0;
    for(let i=0;i<256;i++)if(brightness[i]>count*.001)variations++;
    return {colors:colors.size,hues:sat/count,other:(sat-local)/count,direction:index*15,mid,rim:rim/Math.max(1,ring.length),light:light/count,dark:dark/count,variations};
}

// Generate a single-hue tonal palette. Neutral highlights stay white;
// highlights, shades and antialiasing never carry the original hue through.
function buildRamp(accent,s) {
    const [r,g,b]=accent.rgb;
    const min=Math.min(r,g,b),max=Math.max(r,g,b);
    const channels=accent.rgb.map(c=>(c-min)/(max-min||1));
    const saturation=clamp((max-min)/105,.34,1);
    const pale=s.mid>195&&s.rim<.38;
    const night=s.mid<90&&s.rim<.4;
    const onDark=s.dark>.05&&s.light<.04&&s.mid>145;
    // Correct for differences in perceived brightness across accent hues.
    const axis=(54*channels[0]+183*channels[1]+19*channels[2])/256;
    const adjustment=clamp((axis-.26)*48,-8,30);
    const mid=pale?234:night?60:onDark?183:s.mid<88?86:clamp(118+(s.mid-128)*.48,96,130);
    const control=clamp(mid-(accent.dark?6:0)-(pale||night||onDark?0:adjustment),30,242);
    const center=clamp(s.mid,24,238);
    const nodes=[[0,40,5],[40,77,16],[85,137,24],[123,193,45],[157,226,81],[191,250,147],[222,255,203],[240,255,231],[255,255,255]];
    const table=new Uint8ClampedArray(768);
    let j=1;
    for(let i=0;i<256;i++) {
        let v=i<center?i*control/center:control+(i-center)*(255-control)/(255-center);
        if(night&&s.hues<.02)v=0.87*v+5;
        if(pale&&s.light>.65)v=Math.max(0,v-(255-v)*.12);
        // Boost the separation of subtle lines over light paper.
        if(pale&&s.light>.55&&s.mid>220)v-=clamp((230-v)*.75,0,22)*Math.min(1,v/155);
        if(pale&&v>60&&v<230)v-=Math.max(0,adjustment)*Math.sin(Math.PI*(v-60)/170);
        // If white belongs to the outer plate, make the plate part of
        // the theme. Reserve pure white for isolated ink on darker fields.
        if(pale&&s.mid>244)v-=clamp((v-195)/60,0,1)*(accent.dark?33:23);
        while(j<nodes.length-1&&v>nodes[j][0])j++;
        const [start,h0,l0]=nodes[j-1],[end,h1,l1]=nodes[j],f=(v-start)/(end-start);
        const high=h0+(h1-h0)*f,low=l0+(l1-l0)*f;
        for(let k=0;k<3;k++)table[i*3+k]=v+saturation*(low+(high-low)*channels[k]-v);
    }
    return table;
}
function mapIndex(r,g,b,mode) {
    const y=tone(r,g,b);
    return clamp(Math.round(y+(Math.max(r,g,b)-Math.min(r,g,b))*mode),0,255);
}

// Compare prospective strokes against the original at two spatial scales.
// Penalize merged edges and reject mappings with poor local separation.
function lossFor(a,table,mode) {
    const {w,h,n,row,data,threshold}=a;
    const pix=new Uint8Array(w*h);
    let total=0,lost=0,weak=0;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
        const i=y*row+x*n,p=y*w+x;
        if(n===4&&data[i+3]<threshold)continue;
        const r=data[i],g=data[i+1],b=data[i+2];
        const k=3*mapIndex(r,g,b,mode);
        const level=tone(table[k],table[k+1],table[k+2]);
        pix[p]=level;
        for(let d=1;d<=2;d++)for(let side=0;side<2;side++){
            if((side?y:x)<d)continue;
            const j=i-d*(side?row:n);
            if(n===4&&data[j+3]<threshold)continue;
            const contrast=Math.max(Math.abs(r-data[j]),Math.abs(g-data[j+1]),Math.abs(b-data[j+2]));
            if(contrast<34)continue;
            const result=Math.abs(level-pix[p-d*(side?w:1)]);
            total+=contrast;
            if(result<contrast*.24)lost+=contrast;
            weak+=Math.max(0,contrast*.55-result);
        }
    }
    return total?(lost+weak*.6)/total:0;
}

export function choose(a,accent,protect) {
    if(!accent)return {reason:'off'};
    const s=signature(a);
    if(protect)return {reason:'family'};
    if(s.other>.014)return {reason:'multicolor'};
    if(s.variations>105||s.colors>90||s.colors>65&&s.hues<.1)return {reason:'illustration'};
    if(s.mid<90&&s.hues>.11&&s.rim<.1&&s.light>.04)return {reason:'contrast'};
    const table=buildRamp(accent,s);
    let score=Infinity,mode=0;
    for(const m of [0,-.18,.18]) {
        const loss=lossFor(a,table,m)+Math.abs(m)*.08;
        if(loss<score){score=loss;mode=m;}
    }
    // A highly chromatic mark and its grey outline can have similar
    // brightness despite a strong RGB edge. Separate those levels only
    // when the simpler transfer failed, and validate again at both scales.
    if(score>.075 && s.hues>.18 && s.other<.008 && s.rim<.2) {
        for (const m of [.30,.54]) {
            const loss=lossFor(a,table,m)+m*.08;
            if(loss<score){score=loss;mode=m;}
            if(score<=.075)break;
        }
    }
    if(score>.075)return {reason:'detail',score};
    return {reason:'tone',table,mode,score};
}
export function grade(buf,decision) {
    const {table,mode}=decision;
    const bytes=buf.get_pixels().slice(),row=buf.get_rowstride();
    const {width,height}=buf;
    for(let y=0;y<height;y++)for(let i=y*row,end=i+width*4;i<end;i+=4){
        if(!bytes[i+3])continue;
        const j=3*mapIndex(bytes[i],bytes[i+1],bytes[i+2],mode);
        bytes[i]=table[j];bytes[i+1]=table[j+1];bytes[i+2]=table[j+2];
    }
    return bytes;
}
