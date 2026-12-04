/* Arithmetic for the terminal. Input is parsed as numbers and math operators. */
(() => {
  "use strict";
  let previous = null;
  const startsExpression = /^(?:calc\b|[\d.(+\-−π√=]|(?:ans|pi|e|sqrt|abs)\b)/i;
  function evaluate(input) {
    if (!startsExpression.test(input.trim())) return null;
    const text = input.trim().replace(/^(?:calc\b\s*|=\s*)/i,"").toLowerCase()
      .replace(/[×·]/g,"*").replace(/÷/g,"/").replace(/−/g,"-").replace(/π/g,"pi").replace(/√/g,"sqrt");
    if (!text) return {error:"Enter an expression, for example 52/12."};
    let i=0, token="";
    function advance() {
      while (i<text.length && /\s/.test(text[i])) i++;
      if (i>=text.length) {token="";return;}
      const part=text.slice(i);
      const value=/^(?:(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?|[a-z]+|\*\*|[+*/^%()-])/.exec(part);
      if (!value) throw Error("Unexpected character “"+text[i]+"”.");
      token=value[0];i+=token.length;
    }
    function take(s) {if(token!==s)return false;advance();return true;}
    function finite(n) {if(!Number.isFinite(n))throw Error("Result is outside the real-number range.");return n;}
    function group() {const n=sum();if(!take(")"))throw Error("Missing closing parenthesis.");return n;}
    function primary() {
      const word=token;
      if (take("(")) return group();
      if (/^[\d.]/.test(word)) {advance();return finite(Number(word));}
      if (take("pi")) return Math.PI;
      if (take("e")) return Math.E;
      if (take("ans")) {if(previous===null)throw Error("Calculate a result before using ans.");return previous;}
      if (word==="sqrt"||word==="abs") {
        advance();if(!take("("))throw Error("Use "+word+"(value).");
        const v=group();if(word==="sqrt"&&v<0)throw Error("Square root needs a nonnegative number.");
        return word==="sqrt"?Math.sqrt(v):Math.abs(v);
      }
      throw Error(word?"Expected a number before “"+word+"”.":"Expected a number at the end of the expression.");
    }
    function power() {
      let n=primary();
      while(take("%"))n/=100;
      if(token==="^"||token==="**"){advance();n=finite(n**signed());}
      return n;
    }
    function signed() {if(take("+"))return signed();if(take("-"))return -signed();return power();}
    function product() {
      let n=signed();
      while(true){
        const op=token;
        if(op==="*"||op==="/"||op==="mod")advance();
        else if(!["(","pi","e","ans","sqrt","abs"].includes(op))return n;
        const v=signed();
        if((op==="/"||op==="mod")&&v===0)throw Error("Division by zero is undefined.");
        n=finite(op==="/"?n/v:op==="mod"?n%v:n*v);
      }
    }
    function sum() {
      let n=product();
      while(token==="+"||token==="-"){const op=token;advance();const rhs=product();n=finite(op==="+"?n+rhs:n-rhs);}
      return n;
    }
    try {
      advance();const n=finite(sum());
      if(token)throw Error("Unexpected “"+token+"”. Check the operators and parentheses.");
      previous=n;
      return {value:n,display:String(Number(n.toPrecision(12)))};
    }catch(error){return {error:error.message};}
  }
  window.ArcCalculator=Object.freeze({evaluate});
})();
