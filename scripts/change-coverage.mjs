import { SaxesParser } from 'saxes';

// JaCoCo line counters belong to a package/source file. Never match on
// basename alone, or infer a hit from a different method of the same class.
export function changeCoverage(xml, focus, compiled) {
  const parser=new SaxesParser();
  const files=new Map();
  let pkg, file, owner;
  const endpoints=new Map();
  parser.on('opentag',({name,attributes:a})=>{
    if(name==='package')pkg=a.name;
    if(name==='class')owner=a.name;
    if(name==='method'&&owner) {
      if(!endpoints.has(owner))endpoints.set(owner,[]);
      endpoints.get(owner).push({name:a.name,line:Number(a.line)});
    }
    if(name==='sourcefile') {
      file=new Map();
      files.set((pkg?pkg+'/':'')+a.name,file);
    }
    if(name==='line'&&file)file.set(Number(a.nr),{covered:Number(a.ci),missed:Number(a.mi),
      branchesCovered:Number(a.cb),branchesMissed:Number(a.mb)});
  });
  parser.on('closetag',tag=>{
    if(tag.name==='sourcefile')file=undefined;
    if(tag.name==='class')owner=undefined;
  });
  parser.write(xml).close();
  const rows=focus.goals.map(g=>{
    const key=g.type.replaceAll('.','/');
    const source=files.get(key+'.java');
    const available=compiled.has(g.type)&&!!source;
    const lines=[];
    let hit=0,total=0,ambiguous=0;
    if(available)for(const [line,c] of source) {
      if(!g.ranges.some(([start,end])=>line>=start&&line<end)||!c.covered&&!c.missed) continue;
      // One source line may represent multiple method bodies. Do not credit
      // an overload or a class initializer with executing the selected edit.
      const entries=(endpoints.get(key)??[]).filter(e=>e.line===line);
      if(entries.length>1||entries.some(e=>e.name!==g.signature.split('(')[0]&&!e.name.startsWith('lambda$'))) {
        ambiguous++;
        continue;
      }
      total++;
      if(c.covered>0)hit++;
      if(lines.length<80)lines.push({line,...c});
    }
    return {type:g.type,signature:g.signature,path:g.path,available,hit,total,ambiguous,lines,
      status:!available?'NOT_COMPILED':!total?'UNKNOWN':!hit?'MISS':hit===total?'HIT':'PARTIAL'};
  });
  const hit=rows.reduce((n,r)=>n+r.hit,0),total=rows.reduce((n,r)=>n+r.total,0);
  return {rows,hit,total,omitted:focus.omittedGoals,
    status:!rows.length?'NO_PATH':!total?'UNKNOWN':!hit?'MISS':
      rows.every(r=>r.status==='HIT'&&!r.ambiguous)&&!focus.omittedGoals?'HIT':'PARTIAL'};
}

export function changeVerdict(plan,result) {
  if(!plan.focus)return undefined;
  const target=plan.focus.versions[1].goals.length>0;
  const side=target?'target':'base';
  const evidence=result[side]?.changes;
  return {side,verified:!!evidence?.hit,status:evidence?.status??'UNKNOWN'};
}
