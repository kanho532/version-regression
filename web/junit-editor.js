// The editable draft is independent of the immutable execution plan. All source
// and model text is assigned through DOM properties, never interpreted as HTML.
export function node(tag, text, cls) {
  const n = document.createElement(tag);
  if (text != null) n.textContent = text;
  if (cls) n.className = cls;
  return n;
}
export function group(cls,...children) {
  const n = node('div',null,cls);
  n.append(...children);
  return n;
}
function button(text, fn) {
  const b = node('button',text);
  b.type = 'button';
  b.onclick = fn;
  return b;
}
function label(text, control) {
  const l = node('label',text);
  control.setAttribute('aria-label',text);
  l.append(control);
  return l;
}
const emptyObject=()=>({type:'',create:[],set:[]});
const scalar=['int','long','String','boolean'];
const modes={STATIC:'静态方法',INSTANCE:'实例方法',SPRING:'Spring 容器'};
const operators=['>=','>','<=','<','==','!='];
const list=values=>Array.isArray(values)?values.map(v=>[v,v]):Object.entries(values);
const quote=(type,value)=>{
  if (type==='String') return JSON.stringify(value);
  if (type==='boolean') return ['true','false'].includes(value)?value:'';
  return /^-?\d+$/.test(value)?value:'';
};

export function createEditor(host, invalidate) {
  let spec, rule, bindings, serial=0;
  const rows=(...items)=>group('bj-fields',...items);
  const actions=(...items)=>group('bj-actions',...items);
  function changed(redraw=false) {
    if (redraw) draw();
    invalidate();
  }
  function input(title, value, update, hint='', type='text') {
    const control=node('input');
    control.type=type;
    control.placeholder=hint;
    control.value=value ?? '';
    control.oninput=()=>{
      update(type==='number' ? (control.value===''?null:Number(control.value)) : control.value);
      changed();
    };
    return label(title,control);
  }
  function prop(title,obj,key,hint='',type='text') {
    return input(title,obj[key],v=>{obj[key]=v;},hint,type);
  }
  function select(title, options, value, update, refresh=true) {
    const control=node('select');
    const choices=list(options);
    if (!choices.some(([v])=>v===value)) choices.unshift([value??'',value||'请选择']);
    for(const [v,t] of choices) control.add(new Option(t,v));
    control.value=value ?? '';
    control.onchange=()=>{ update(control.value); changed(refresh); };
    return label(title,control);
  }
  function add(text,fn) {
    return button(text,()=>{fn();changed(true);});
  }
  function remove(array,i,extra=()=>{}) {
    const b=add('移除',()=>{array.splice(i,1); extra();});
    b.className='bj-remove';
    return b;
  }
  function section(title,...children) {
    return group('bj-sub',node('h4',title),...children);
  }
  function slot(title,obj,key,refresh=false) {
    bindings.push([obj,key]);
    const l=select(title,spec.fields.map(f=>f.name),obj[key],v=>{obj[key]=v;},refresh);
    l.lastElementChild.dataset.slot=String(bindings.length-1);
    return l;
  }
  function rename(f,v) {
    const old=f.name;
    f.name=v;
    if(spec.fields.some(o=>o!==f&&o.name===old)) return;
    if(rule.field===old) rule.field=v;
    for(const control of host.querySelectorAll('select[data-slot]')) {
      const [obj,key]=bindings[control.dataset.slot];
      if (obj[key]===old) obj[key]=v;
      for(const option of control.options) if(option.value===old) { option.value=v; option.text=v; }
      control.value=obj[key];
    }
  }
  function fieldRow(f,i) {
    const type=select('数据类型',scalar,f.type,type=>{
      delete f.min; delete f.max; delete f.values;
      f.type=type;
      if(type==='String') f.values=[];
      if(type==='int'||type==='long') Object.assign(f,{min:0,max:100});
    });
    const controls=rows(input('字段名',f.name,v=>rename(f,v),'英文标识符'),type);
    if(f.type==='int'||f.type==='long') controls.append(prop('最小值',f,'min','','number'),prop('最大值',f,'max','','number'));
    if(f.type==='boolean') controls.append(node('small','可取 true 或 false'));
    const block=group('bj-unit',controls);
    if(f.type==='String') {
      const values=group('bj-values');
      for(const [j,v] of f.values.entries())
        values.append(actions(prop('取值 '+(j+1),f.values,j,'空字符串'),remove(f.values,j)));
      block.append(values,add('添加字符串取值',()=>f.values.push('')),node('small','限可打印 ASCII 字符。保留空格，空白输入框表示空字符串。'));
    }
    block.append(add('删除字段',()=>{
      const simple=linked();
      spec.fields.splice(i,1);
      if(simple) spec.args.splice(i,1);
    }));
    return block;
  }
  function linked() {
    return spec.args.length===spec.fields.length&&spec.fields.every((f,i)=>spec.args[i]===f.name);
  }
  function first() {return spec.fields[0]?.name??'';}
  function valueEditor(title,obj,key,depth,del,property) {
    const v=obj[key];
    const simple=typeof v==='string';
    const row=actions(node('strong',title));
    if(property) row.append(property);
    if(depth<4) row.append(select('传参方式',{field:'输入字段',object:'构造对象'},simple?'field':'object',
      kind=>{obj[key]=kind==='field'?first():emptyObject();}));
    if(simple) row.append(slot('绑定字段',obj,key));
    if(del) row.append(del);
    const panel=group('bj-binding',row);
    if(!simple) panel.append(objectEditor(v,depth));
    return panel;
  }
  function objectEditor(o,depth,receiver=false) {
    o.create??=[];
    o.set??=[];
    const panel=group('bj-object');
    const header=rows();
    if(!receiver) header.append(prop('对象完整类名',o,'type','如 demo.Order'));
    header.append(input('静态工厂（可选）',o.factory,v=>{if(v)o.factory=v;else delete o.factory;},'留空使用构造器'));
    panel.append(header);
    for(const [j] of o.create.entries()) {
      const property=input('对应属性（可选）',o.properties?.[j],v=>{
        o.properties??=o.create.map(()=>'');
        o.properties[j]=v;
      },'如 amount');
      panel.append(valueEditor('构造参数 '+(j+1),o.create,j,depth+1,remove(o.create,j,()=>o.properties?.splice(j,1)),property));
    }
    for(const [j,s] of o.set.entries()) {
      panel.append(valueEditor('Setter',s,'value',depth+1,remove(o.set,j),prop('属性名',s,'property','如 name')));
    }
    const target=()=>o.type?.split('.').at(-1)||'对象';
    const constructor=add('',()=>{o.create.push(first());o.properties?.push('');});
    const setter=add('',()=>o.set.push({property:'',value:first()}));
    function describe() {
      constructor.textContent='添加构造参数 · '+target();
      setter.textContent='添加 setter · '+target();
    }
    describe();
    if(!receiver) header.querySelector('input').addEventListener('input',describe);
    panel.append(actions(constructor,setter));
    return panel;
  }
  function dependencies() {
    const panel=section('Spring 依赖',node('small','用实现类装配真实依赖，或使用 Mockito 模拟接口。替身的参数和返回值从输入字段选择。'));
    for(const [i,b] of spec.beans.entries()) {
      const row=actions(typeof b==='string'?prop('实现类',spec.beans,i,'完整类名'):node('strong','手动构造 Bean'),
        add('改为 Mock',()=>{spec.mocks.push({type:typeof b==='string'?b:b.type,stubs:[]});spec.beans.splice(i,1);}),
        remove(spec.beans,i));
      const unit=group('bj-unit',row);
      if(typeof b!=='string') unit.append(objectEditor(b,0));
      panel.append(unit);
    }
    for(const [i,m] of spec.mocks.entries()) {
      const unit=group('bj-unit',rows(prop('Mock 接口',m,'type','完整类名'),
        input('Bean 名（可选）',m.name,v=>{if(v)m.name=v;else delete m.name;},'自动命名'),
        select('主依赖',{yes:'是',no:'否'},m.primary===false?'no':'yes',v=>{m.primary=v==='yes';},false)));
      for(const [j,s] of m.stubs.entries()) {
        const stub=group('bj-binding',actions(prop('模拟方法',s,'method','如 findRate'),slot('返回字段',s,'returns'),remove(m.stubs,j)));
        s.args.forEach((_,k)=>stub.append(actions(slot('方法参数 '+(k+1),s.args,k),remove(s.args,k))));
        stub.append(add('添加方法参数',()=>s.args.push(first())));
        unit.append(stub);
      }
      unit.append(actions(add('添加模拟行为',()=>m.stubs.push({method:'',args:[],returns:first()})),
        add('改为实现类',()=>{spec.beans.push(m.type);spec.mocks.splice(i,1);}),remove(spec.mocks,i)));
      panel.append(unit);
    }
    panel.append(actions(add('添加实现类',()=>spec.beans.push('')),add('手动构造 Bean',()=>spec.beans.push(emptyObject())),
      add('添加 Mock',()=>spec.mocks.push({type:'',stubs:[]}))));
    return panel;
  }
  function oracle() {
    const panel=section('独立预期',node('small','根据业务需求确定期望值。执行时两个版本使用同一条规则。'));
    const kinds={constant:'固定值',field:'等于某个输入',compare:'比较两个值',condition:'满足条件时返回不同值',expression:'自定义表达式'};
    if(spec.returns!=='boolean') delete kinds.compare;
    const line=rows(select('预期规则',kinds,rule.kind,v=>{rule.kind=v;}));
    const k=rule.kind;
    function literal(title,key,type) {
      if (type==='boolean') return select(title,{true:'true',false:'false'},rule[key],v=>{rule[key]=v;},false);
      return prop(title,rule,key,type==='String'?'留空表示空字符串':'填写整数',type==='String'?'text':'number');
    }
    if(k==='constant') line.append(literal('固定预期值','yes',spec.returns));
    if(k==='field') line.append(slot('预期字段',rule,'field'));
    if(k==='compare'||k==='condition') {
      const f=spec.fields.find(f=>f.name===rule.field);
      line.append(slot('判断字段',rule,'field',true),select('比较符',operators,rule.op,v=>{rule.op=v;},false),
        literal('比较值','threshold',f?.type??'int'));
      if(k==='condition') line.append(literal('条件成立','yes',spec.returns),literal('条件不成立','no',spec.returns));
    }
    if(k==='expression') {
      const editor=prop('预期表达式',spec,'expected','如 quantity >= 10 ? 8 : 12');
      const shortcuts=actions(node('small','插入字段'));
      for(const f of spec.fields) shortcuts.append(button(f.name,()=>{
        const box=editor.lastElementChild;
        box.setRangeText(f.name,box.selectionStart,box.selectionEnd,'end');
        box.focus();box.dispatchEvent(new Event('input'));
      }));
      panel.append(line,editor,shortcuts);
    } else panel.append(line);
    panel.append(prop('预期依据',spec,'requirement','填写需求、验收标准或业务规则'));
    return panel;
  }
  function expected() {
    if(rule.kind==='expression') return spec.expected;
    if(rule.kind==='field') return rule.field;
    const yes=quote(spec.returns,rule.yes);
    if(rule.kind==='constant') return yes;
    const type=spec.fields.find(f=>f.name===rule.field)?.type;
    const right=quote(type,rule.threshold);
    if(!type||!right) return '';
    const check=rule.field+' '+rule.op+' '+right;
    if(rule.kind==='compare') return check;
    const no=quote(spec.returns,rule.no);
    return yes&&no?check+' ? '+yes+' : '+no:'';
  }
  function draw() {
    bindings=[];
    host.replaceChildren();
    const call=section('被测方法',rows(prop('完整类名',spec,'type'),prop('方法',spec,'method'),
      select('调用方式',modes,spec.mode,v=>{spec.mode=v;})));
    const fields=section('输入字段',node('small','按实际业务核对范围。新字段也可供对象构造或 Mock 使用。'));
    spec.fields.forEach((f,i)=>fields.append(fieldRow(f,i)));
    fields.append(add('添加字段',()=>{
      const simple=linked();
      let name;
      do {name='input'+(++serial);} while(spec.fields.some(f=>f.name===name));
      spec.fields.push({name,type:'int',min:0,max:100});
      if(simple) spec.args.push(name);
    }));
    const args=section('方法参数与对象',node('small','按 Java 方法签名从左到右绑定。仅供 Mock 使用的字段无需作为方法参数。'));
    spec.args.forEach((_,i)=>args.append(valueEditor('参数 '+(i+1),spec.args,i,0,remove(spec.args,i))));
    args.append(add('添加方法入参',()=>spec.args.push(first())));
    if(spec.mode==='INSTANCE') {
      spec.receiver??={...emptyObject(),type:spec.type};
      args.append(node('h4','被测实例'),objectEditor(spec.receiver,0,true));
    }
    host.append(call,fields,args);
    if(spec.mode==='SPRING') host.append(dependencies());
    const result=rows(select('返回形式',{scalar:'直接返回',object:'读取返回对象属性'},spec.result?'object':'scalar',v=>{
      if(v==='object')spec.result={type:'',accessor:''};else delete spec.result;
    }),select('断言值类型',scalar,spec.returns,v=>{spec.returns=v;if(rule.kind==='compare'&&v!=='boolean')rule.kind='constant';}));
    if(spec.result) result.append(prop('返回对象类名',spec.result,'type'),prop('读取方法',spec.result,'accessor','如 getAmount'));
    host.append(section('返回值',result),oracle(),section('生成范围',rows(
      prop('测试主题',spec,'concept','说明要检验的业务情形'),prop('生成条数（1–12）',spec,'count','','number'))));
  }
  function load(value) {
    spec=structuredClone(value);
    spec.fields??=[];
    spec.args??=spec.fields.map(f=>f.name);
    spec.beans??=[];
    spec.mocks??=[];
    spec.mode??='STATIC';
    spec.count??=1;
    rule={kind:spec.expected?'expression':spec.returns==='boolean'&&spec.fields.length?'compare':'constant',
      field:first(),op:'>=',yes:'',no:'',threshold:''};
    draw();
    host.hidden=false;
  }
  function read(validate=true) {
    const out=structuredClone(spec);
    out.expected=expected();
    if(out.mode!=='SPRING') {delete out.beans;delete out.mocks;}
    if(!out.mocks?.length) delete out.mocks;
    if(!out.beans?.length) delete out.beans;
    if(out.mode!=='INSTANCE') delete out.receiver;
    else out.receiver.type=out.type;
    const names=out.fields.map(f=>f.name);
    const requireField=v=>{if(validate&&!names.includes(v)) throw Error('字段绑定已失效，请重新选择输入字段');};
    function clean(obj) {
      if(typeof obj==='string') return requireField(obj);
      if(!obj) return;
      if(validate&&!obj.type) throw Error('请填写构造对象的完整类名');
      if(obj.properties?.every(v=>!v)) delete obj.properties;
      if(validate&&obj.properties?.some(v=>!v)) throw Error('构造参数的对应属性请全部填写或全部留空');
      obj.create.forEach(clean);
      obj.set.forEach(s=>clean(s.value));
    }
    out.args.forEach(clean);
    clean(out.receiver);
    for(const b of out.beans??[]) if(typeof b!=='string') clean(b);
    for(const m of out.mocks??[]) for(const s of m.stubs) {
      s.args.forEach(requireField);
      requireField(s.returns);
    }
    if(validate) {
      if(!out.type||!out.method||!out.returns) throw Error('请确认被测类、方法和返回类型');
      if(out.fields.length>8||out.args.length>8) throw Error('每个方法最多支持 8 个字段和 8 个入参');
      if(new Set(names).size!==names.length || names.some(n=>!/^[A-Za-z]\w{0,63}$/.test(n))) throw Error('字段名需唯一，以英文字母开头，仅含字母、数字和下划线');
      for(const f of out.fields) {
        if(f.type==='String'&&!f.values.length) throw Error('请为 '+f.name+' 添加字符串取值');
        if(f.type==='String'&&(f.values.length>100||f.values.some(s=>!/^[ -~]{0,256}$/.test(s))))
          throw Error(f.name+' 最多 100 个字符串，每个最多 256 个可打印 ASCII 字符');
        if(['int','long'].includes(f.type)&&(!Number.isInteger(f.min)||!Number.isInteger(f.max)||f.min>f.max||f.min< -2147483648||f.max>2147483647))
          throw Error('请检查 '+f.name+' 的上下限，当前支持 32 位有符号整数范围');
      }
      if(!out.requirement?.trim()||!out.concept?.trim()) throw Error('请填写预期依据与测试主题');
      if(!out.expected?.trim()) throw Error('请填写完整的预期规则');
      if(out.result&&(!out.result.type||!out.result.accessor)) throw Error('请补全返回对象类名和读取方法');
      if(!Number.isInteger(out.count)||out.count<1||out.count>12) throw Error('生成条数须为 1 至 12 的整数');
      const combinations=out.fields.reduce((n,f)=>n*(f.type==='String'?new Set(f.values).size:f.type==='boolean'?2:f.max-f.min+1),1);
      if(out.count>combinations) throw Error('当前只有 '+combinations+' 种输入组合，请减少生成条数或扩大取值范围');
    }
    return out;
  }
  return {load,read};
}
