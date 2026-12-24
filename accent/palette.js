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
    const flat = ring.filter(value => Math.abs(value - mid) <= 6).length / Math.max(1, ring.length);
    let variations=0;
    for(let i=0;i<256;i++)if(brightness[i]>count*.001)variations++;
    return {flat,colors:colors.size,hues:sat/count,other:(sat-local)/count,direction:index*15,mid,rim:rim/Math.max(1,ring.length),light:light/count,dark:dark/count,variations};
}

// Keep the darkest contours close to graphite. Use the full hue for
// middle tones, then taper chroma to white without recoloring highlights.
export function tones(accent) {
    const lo = Math.min(...accent.rgb);
    const span = Math.max(...accent.rgb) - lo;
    const axis = accent.rgb.map(c => (c - lo) / (span || 1));
    const vivid = clamp(span / 112, 0.34, 1);
    const weight = (54 * axis[0] + 183 * axis[1] + 19 * axis[2]) / 256;
    const bias = (weight - 0.25) * vivid;
    const color = (hi, low, correction = 1) => axis.map(t => {
        const chroma = (hi - low) * vivid;
        const neutral = (hi + low) / 2;
        return clamp(Math.round(neutral + chroma * (t - 0.5) -
            bias * chroma * correction), 0, 255);
    });
    return {
        edge: [48, 55, 71],
        carbon: [39, 44, 57],
        glyph: color(206, 46, .83),
        ink: color(176, 37, .74),
        accent: color(228, 74, .76),
        soft: color(252, 149, .52),
        mist: color(255, 205, .26),
        paper: color(255, accent.dark ? 227 : 239, .1),
        white: [255, 255, 255],
    };
}

function buildRamp(accent, s) {
    const t = tones(accent);
    // An isolated bright glyph on a flat plate can exchange foreground
    // and background. Preserve the plate on detailed artwork and gradients.
    const simple = s.flat > .77 && s.mid < 181 && s.light > .09 &&
        s.light < .48 && s.other < .004 && s.colors < 50 &&
        (s.hues + s.light > .9 || s.dark + s.light > .87);
    const fine = s.flat > .83 && s.mid < 92 && s.hues < .1 &&
        s.light < .02 && s.variations < 30;
    const reverse = simple || fine;
    const pale = s.mid > 192 && s.rim < .38;
    const dark = s.mid < 92 && s.rim < .4;
    const center = clamp(s.mid, 24, 238);
    // A mid-grey plate often surrounds white paper. Reserve pure white
    // for that paper instead of washing out both sides of the boundary.
    const control = pale ? (s.mid < 220 ? 208 : 237)
        : dark ? 48 : clamp(130 + (s.mid - 128) * .36, 115, 145);
    const nodes = reverse
        ? [[0, t.white], [center, t.paper], [255, s.hues < .01 ? t.ink : t.glyph]]
        : [[0, t.carbon], [48, dark ? t.edge : t.ink], [128, t.accent],
            [182, t.soft], [213, t.mist], [237, t.paper], [255, t.white]];
    const table = new Uint8ClampedArray(768);
    let j = 1;
    for (let i = 0; i < 256; i++) {
        let v = i < center ? i * control / center
            : control + (i - center) * (255 - control) / (255 - center);
        if (reverse) {
            const delta = Math.max(0, i - center) / (255 - center);
            v = i <= center ? i : center + (255 - center) * Math.min(1, delta * (fine ? 2.15 : 1));
        }
        if (pale && s.mid >= 220 && i < center) {
            const distance = (center - i) / center;
            v = control * (1 - Math.pow(distance, .68));
        }
        if (pale && s.mid > 244)
            v -= clamp((v - 185) / 70, 0, 1) * 18;
        while (j < nodes.length - 1 && v > nodes[j][0])
            j++;
        const [start, a] = nodes[j - 1], [end, b] = nodes[j];
        const f = (v - start) / (end - start);
        for (let k = 0; k < 3; k++)
            table[3 * i + k] = a[k] + (b[k] - a[k]) * f;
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
