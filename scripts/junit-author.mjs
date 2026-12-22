import { z } from 'zod';
import { readProposal, fingerprint } from './plan-format.mjs';
import { freezeJUnit, validateArgs } from './junit-design.mjs';
import { render } from './business-junit-design.mjs';

const text=z.string().trim().min(1).max(240);
const method=z.object({risk:text, args:z.array(z.union([z.number().int(),z.string(),z.boolean()])).max(8),
  code:z.string().max(6000)}).strict();
const proposal=z.object({objective:text,methods:z.array(method).min(1).max(24)}).strict();
const javaValue=(v,t)=>JSON.stringify(v)+(t==='long'?'L':'');
const id=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;

// Parse a deliberately small Java grammar. Bind literals, aliases, constructor
// arguments, setters, stubs and the final call against the independent contract.
// Emit only consumed tokens. Never interpolate the unparsed reply.
function verifyMethod(spec,{args,code},expected) {
  if(/\\u|[^\x20-\x7e\r\n\t]/.test(code))throw Error('Java 源码只接受可打印 ASCII，禁止 Unicode 转义');
  const tokens=[];
  const lex=/\s+|"(?:[^"\\\r\n]|\\["\\])*"|[A-Za-z][A-Za-z0-9_]*|-?\d+L?|[@(){}.,;=]/gy;
  for(let i=0;i<code.length;){
    lex.lastIndex=i;
    const token=lex.exec(code)?.[0];
    if(!token)throw Error('非法 Java 标记，位置 '+i);
    if(token.trim())tokens.push(token);
    i+=token.length;
  }
  let p=0;
  const peek=()=>tokens[p];
  function take(want){
    const t=tokens[p++];
    if(t===undefined||want!==undefined&&t!==want)throw Error('Java 位置 '+p+' 需要 '+want+'，收到 '+t);
    return t;
  }
  const accept=t=>peek()===t&&!!take();
  function path(s){ for(const [i,x] of s.split('.').entries()){if(i)take('.');take(x);} }
  take('@');take('Test');accept('public');take('void');
  const name=take();
  if(!/^test[A-Za-z0-9]{1,60}$/.test(name))throw Error('方法名必须为 test 加英文字母或数字');
  take('(');take(')');if(accept('throws'))take('Exception');take('{');
  const vars=new Map(),lines=[];
  const field=k=>{
    const i=spec.fields.findIndex(f=>f.name===k);
    if(i<0)throw Error('字段不存在');
    return javaValue(args[i],spec.fields[i].type);
  };
  function value(depth=0){
    if(depth>6)throw Error('Java 嵌套太深');
    const first=peek();
    if(vars.has(first)){
      const v=vars.get(take());
      if(v.used)throw Error('局部对象不得重复使用');
      v.used=true;
      return {...v,src:first};
    }
    if(/^(?:true|false|-?\d+L?|".*")$/.test(first??''))return {src:take(),scalar:first};
    const ctor=accept('new');
    const parts=[take()];
    while(accept('.'))parts.push(take());
    if(parts.some(s=>!id.test(s)))throw Error('需要完整类型名');
    const factory=ctor?undefined:parts.pop();
    take('(');
    const create=[];
    if(peek()!==')')do{create.push(value(depth+1));}while(accept(','));
    take(')');
    const type=parts.join('.');
    return {type,create,factory,set:[],src:(ctor?'new '+type:type+'.'+factory)+'('+create.map(a=>a.src).join(', ')+')'};
  }
  function match(v,binding){
    if(typeof binding==='string'){
      if(v.scalar!==field(binding))throw Error('字段字面量与 args 不一致 '+binding);
    }else{
      if(v.type!==binding.type||v.create.length!==binding.create.length||
        binding.factory&&binding.factory!==v.factory||v.set.length!==binding.set.length)
        throw Error('对象构造或属性不符合绑定 '+binding.type);
      v.create.forEach((child,i)=>match(child,binding.create[i]));
      v.set.forEach(({method,arg},i)=>{
        const {property,value}=binding.set[i];
        if(method!=='set'+property[0].toUpperCase()+property.slice(1))throw Error('setter 不匹配');
        match(arg,value);
      });
    }
    return v.src;
  }
  function call(){
    let target=spec.type;
    if(spec.mode==='INSTANCE')target=match(value(),spec.receiver);
    else { if(spec.mode==='SPRING')target='subject';path(target); }
    take('.');take(spec.method);take('(');
    const params=spec.args.map((arg,i)=>{if(i)take(',');return match(value(),arg);});
    take(')');
    if(spec.result){take('.');take(spec.result.accessor);take('(');take(')');}
    return target+'.'+spec.method+'('+params.join(', ')+')'+(spec.result?'.'+spec.result.accessor+'()':'');
  }
  const stubs=(spec.mocks??[]).flatMap((m,i)=>m.stubs.map(s=>
    'org.mockito.Mockito.when(mock'+i+'.'+s.method+'('+s.args.map(field).join(', ')+')).thenReturn('+field(s.returns)+');'));
  while(peek()!=='assertEquals'){
    if(accept('var')){
      const key=take();
      if(!id.test(key)||/^(?:subject|context|mock\d+|value\d+|EXPECTED|true|false|new|org|assertEquals)$/.test(key)||
          key===spec.type.split('.')[0]||vars.has(key))
        throw Error('无效或重复的局部变量');
      take('=');
      const v=value();
      if(!v.type)throw Error('var 仅用于对象');
      vars.set(key,v);
      take(';');lines.push('var '+key+' = '+v.src+';');
    }else if(vars.has(peek())){
      const key=take(),v=vars.get(key);
      if(v.used)throw Error('对象已绑定');
      take('.');const method=take();take('(');const arg=value();take(')');take(';');
      v.set.push({method,arg});
      lines.push(key+'.'+method+'('+arg.src+');');
    }else if(stubs.length){
      const stub=stubs.shift(),start=p;
      while(take()!==';'){}
      if(tokens.slice(start,p).join('')!==stub.match(lex)?.filter(t=>t.trim()).join(''))throw Error('Mock 行为与绑定不符');
      lines.push(stub);
    }else throw Error('仅允许对象声明、setter、Mockito 和最终 assertEquals');
  }
  take('assertEquals');take('(');take('EXPECTED');take(',');
  const actual=call();
  take(')');take(';');take('}');
  if(p!==tokens.length||stubs.length||[...vars.values()].some(v=>!v.used))throw Error('多余语句、未使用对象或缺少 Mock');
  lines.push('assertEquals('+javaValue(expected,spec.returns)+', '+actual+');');
  return {name,lines};
}

export function recognizeSource(profile,raw,previous=[],repair){
  const {draft}=readProposal(raw);
  const {objective,methods}=proposal.parse(draft);
  const names=new Set(),inputs=new Set();
  if(previous.length?methods.length>3:methods.length!==(repair?.length??profile.spec.count))throw Error('生成条数不符');
  const all=[...previous,...methods].map(({args,risk,code},i)=>{
    validateArgs(profile.spec.fields,args);
    const {name}=verifyMethod(profile.spec,{args,code},0);
    const key=JSON.stringify(args);
    if(names.has(name)||inputs.has(key))throw Error('禁止重复测试名或输入');
    if(repair&&(repair[i]?.name!==name||JSON.stringify(repair[i].args)!==key))throw Error('修复不得改变用例名、输入或顺序');
    names.add(name);inputs.add(key);
    return {name,args,risk,code};
  });
  if(all.length>24)throw Error('测试最多 24 条');
  return {format:'java-source',plan:{objective,methods:all}};
}

export function freezeSource(draft,inventories){
  const {profile,plan}=draft;
  const snapshot=freezeJUnit(draft,inventories);
  const methods=snapshot.cases.map((c,i)=>{
    const {lines}=verifyMethod(profile.spec,plan.methods[i],c.expected);
    return render(profile.spec,c,draft,lines);
  });
  const code=['import org.junit.jupiter.api.Test;','import static org.junit.jupiter.api.Assertions.assertEquals;',
    '','public class GeneratedRegressionTest {',methods.join('\n\n'),'}',''].join('\n');
  return {...snapshot,code,codeHash:fingerprint(code)};
}
