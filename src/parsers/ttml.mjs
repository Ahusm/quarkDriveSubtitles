import { assert } from '../core/transport.mjs';

// Plain-text TTML/DFXP subset, media clock and parallel containers only.
// Reject timed spans, image captions, sequential containers and unsupported
// time bases rather than flattening them into incorrectly timed captions.
const TTML_NS='http://www.w3.org/ns/ttml', TTML_OLD_NS='http://www.w3.org/2006/10/ttaf1', TTML_PARAM=TTML_NS+'#parameter', XML_NS='http://www.w3.org/XML/1998/namespace';
function ttmlTime(value,clock={frame:30,sub:1,tick:1,nominal:30}){
    const s=value.trim();let result,m;
    if((m=/^(\d{2,}):([0-5]\d):([0-5]\d)(\.\d+)?$/.exec(s)))result=+m[1]*3600+ +m[2]*60+ +m[3]+ +(m[4]||0);
    else if((m=/^(\d{2,}):([0-5]\d):([0-5]\d):(\d{2,})(?:\.(\d+))?$/.exec(s))){assert(+m[4]<clock.nominal&&+(m[5]||0)<clock.sub,'TTML 帧时间超出范围');result=+m[1]*3600+ +m[2]*60+ +m[3]+(+m[4]+ +(m[5]||0)/clock.sub)/clock.frame;}
    else if((m=/^(\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(s)))result=+m[1]*({h:3600,m:60,s:1,ms:.001,f:1/clock.frame,t:1/clock.tick}[m[2]]);
    else throw Error('不支持的 TTML 时间表达式：'+s.slice(0,40));
    assert(Number.isFinite(result)&&result>=0&&result<=1e8,'TTML 时间超出范围');return result;
}
function parseTtml(text){
    assert(typeof DOMParser==='function','当前环境不支持 XML 字幕解析');
    assert(!/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text),'TTML 不允许 DTD 或实体声明');
    const doc=new DOMParser().parseFromString(text,'application/xml'),root=doc.documentElement;
    assert(root?.localName==='tt'&&[TTML_NS,TTML_OLD_NS].includes(root.namespaceURI)&&!doc.getElementsByTagNameNS('*','parsererror').length,'TTML XML 格式无效');
    const ns=root.namespaceURI,param=n=>root.getAttributeNS(TTML_PARAM,n)||root.getAttributeNS(TTML_OLD_NS+'#parameter',n);
    assert(!param('timeBase')||param('timeBase')==='media','仅支持 TTML media 时间基准');
    assert(!param('dropMode')||param('dropMode')==='nonDrop','不支持 TTML drop-frame 时间基准');
    const positive=(v,d)=>{if(v==null||v==='')return d;assert(/^\d+$/.test(v)&&+v>0&&+v<=1e6,'TTML 时间基准无效');return +v;};
    const nominal=positive(param('frameRate'),30),sub=positive(param('subFrameRate'),1),mult=param('frameRateMultiplier');
    let frame=nominal;
    if(mult){const m=/^(\d+)\s+(\d+)$/.exec(mult.trim());assert(m,'TTML 帧率比例无效');frame*=positive(m[1],1)/positive(m[2],1);}
    const tick=positive(param('tickRate'),param('frameRate')?frame*sub:1),clock={frame,nominal,sub,tick};
    const out=[];let visited=0;
    const check=(depth)=>assert(++visited<=200000&&depth<=64,'TTML 文档结构超限');
    const interval=(el,start,end)=>{assert(!Array.from(el.attributes).some(a=>a.localName==='backgroundImage'),'不支持 TTML 图像字幕');assert(!el.hasAttribute('timeContainer')||el.getAttribute('timeContainer')==='par','不支持 TTML 顺序时间容器');const attr=(n,d)=>el.hasAttribute(n)?ttmlTime(el.getAttribute(n),clock):d;const at=start+attr('begin',0);return [at,Math.min(end,start+attr('end',Infinity),at+attr('dur',Infinity))];};
    const xmlSpace=(el,inherit)=>el.getAttributeNS(XML_NS,'space')==='preserve'?true:el.getAttributeNS(XML_NS,'space')==='default'?false:inherit;
    const paragraph=(el,preserve,depth)=>{
        const parts=[];let space=false,hasText=false;
        const push=value=>{if(value){parts.push(value);hasText=!value.endsWith('\n');}};
        const walk=(node,p,level)=>{check(level);
            if(node.nodeType===3||node.nodeType===4){const value=node.nodeValue||'';if(p){if(space&&hasText&&!/^\s/.test(value))push(' ');space=false;push(value);return;}
                const normalized=value.replace(/[ \t\r\n]+/g,' '),body=normalized.replace(/^ +| +$/g,'');
                if(body){if(hasText&&(space||normalized.startsWith(' ')))push(' ');push(body);space=normalized.endsWith(' ');}else if(normalized)space=hasText;return;}
            if(node.nodeType!==1)return;
            assert(node.namespaceURI===ns&&['span','br'].includes(node.localName),'不支持 TTML 非文本段落内容');
            assert(!['begin','end','dur','timeContainer'].some(a=>node.hasAttribute(a)),'不支持 TTML 段落内独立计时');
            if(node.localName==='br'){parts.push('\n');space=false;hasText=false;return;}
            for(const child of node.childNodes)walk(child,xmlSpace(node,p),level+1);
        };
        for(const child of el.childNodes)walk(child,preserve,depth+1);
        return parts.join('').trim();
    };
    const visit=(el,parentStart,parentEnd,preserve,depth)=>{check(depth);assert(el.namespaceURI===ns&&['body','div','p'].includes(el.localName),'不支持 TTML 文本容器');
        const [start,end]=interval(el,parentStart,parentEnd),p=xmlSpace(el,preserve);
        if(end<=start)return;
        if(el.localName==='p'){assert(Number.isFinite(end),'TTML 段落缺少有限结束时间');const body=paragraph(el,p,depth);if(body){assert(out.length<50000,'字幕数量超限');out.push({start,end,text:body});}return;}
        for(const child of el.children)visit(child,start,end,p,depth+1);
    };
    const bodies=Array.from(root.children).filter(e=>e.namespaceURI===ns&&e.localName==='body');assert(bodies.length===1,'TTML 缺少唯一 body');
    const [start,end]=interval(root,0,Infinity);visit(bodies[0],start,end,xmlSpace(root,false),0);assert(out.length,'未识别到有效 TTML 文本字幕');return out.sort((a,b)=>a.start-b.start);
}
export { ttmlTime, parseTtml };
