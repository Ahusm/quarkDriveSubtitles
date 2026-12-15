    // Shared visible-text normalization for embedded and external WebVTT.
    // Native styling applies; WebVTT CSS and regions are not retained.
    function plainWebVtt(text){
        const entities={amp:'&',lt:'<',gt:'>',nbsp:'\u00a0',lrm:'\u200e',rlm:'\u200f'};
        return text.replace(/<\/?(?:b|i|u|c|v|ruby|rt|lang)(?=[.\s>])[^>]*>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/gi,'').replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g,(_,key)=>entities[key]).replace(/\r\n?/g,'\n');
    }

export { plainWebVtt };
