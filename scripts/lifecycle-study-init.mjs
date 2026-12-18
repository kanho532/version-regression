import { freezeId } from './freeze-junit-lifecycle.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { root, run } from './runtime.mjs';
import assert from 'node:assert/strict';
import { fingerprint } from './plan-format.mjs';

const study = join(root,'.local/lifecycle-study');
const extra=process.argv.includes('--follow');
assert.equal(freezeId,extra?'9e7ada2c7a09a1c626647b3f70ab8cd8c2fb7a9882748c866542abcc6173b1cb':
  '640528a676c8220439169f73a9dd1f2f1258fe8964d9ffd3d0f5fc783f55bee2','请使用协议对应的冻结源码');
const field = (name,values) => ({ name,type:'String',values });
const samples = extra ? {
  jsoup: {
    url:'https://github.com/jhy/jsoup',commit:'d90d57521d931db7bf7ee464a4c0a1a9293db088',module:'',
    api:'https://github.com/jhy/jsoup/blob/d90d57521d931db7bf7ee464a4c0a1a9293db088/src/main/java/org/jsoup/internal/StringUtil.java',
    before:'if (string == null || string.isEmpty())',after:'if (string == null || string.length() <= 1)',
    spec:{type:'org.jsoup.internal.StringUtil',method:'isBlank',mode:'STATIC',
      fields:[field('text',['',' ','  ','     ','a','A','0','!','Hi','A B',' A','A '])],
      returns:'boolean',concept:'判断输入文本是否空白，兼顾不同长度和空格位置',
      requirement:'输入域内仅空字符串或全部由 ASCII 空格组成的文本为空白，任何可见字符均非空白',
      expected:'text == "" || text == " " || text == "  " || text == "     "',count:6}
  }
} : {
  greet: {
    url:'https://github.com/spring-guides/gs-rest-service', commit:'331517b6d0d187f470523a4386d3ad915cdd5408', module:'complete',
    api:'https://spring.io/guides/gs/rest-service/',
    before:'template.formatted(name)', after:'template.formatted(name.split(" ", 2)[0])',
    spec:{type:'com.example.restservice.GreetingController',method:'greeting',mode:'SPRING',
      fields:[field('label',['World','User','J','Ana Li','Sam Ray','Dr Lee','Jo-Anne','A&B','T.A.','8','Rae','Kai'])],
      result:{type:'com.example.restservice.Greeting',accessor:'content'},returns:'String',
      concept:'根据显示名生成欢迎信息，选择代表不同格式的显示名',requirement:'完整显示传入的名字，前缀 Hello, 和空格，结尾为叹号',
      expected:'"Hello, " + label + "!"',count:6}
  },
  mysql: {
    url:'https://github.com/spring-guides/gs-accessing-data-mysql',commit:'030388341cf1ec0b1b21fde15801f9d26fb27748',module:'complete',
    api:'https://spring.io/guides/gs/accessing-data-mysql/',
    before:'return "Saved";',after:'return name.length() > 8 ? "Rejected" : "Saved";',
    spec:{type:'com.example.accessingdatamysql.MainController',method:'addNewUser',mode:'SPRING',
      fields:[field('alias',['Bo','Y','Alberta','Evan Yang','Leighton','Benedict','Charlotte','Riley','Quinn-Ann','Rina']),
        field('contact',['a@example.org','atlas.test@example.org','s+news@example.org'])],
      mocks:[{type:'com.example.accessingdatamysql.UserRepository',name:'userRepository',stubs:[]}],
      returns:'String',concept:'创建账户时提交昵称和有效联系邮箱，检查写入后的回执',
      requirement:'仓库写入正常返回时，所有域内有效请求都收到 Saved 回执',expected:'"Saved"',count:6}
  },
  codec:{
    url:'https://github.com/apache/commons-codec',commit:'739b31cfa5e2f28e243c8ffabef7868fd46cfed4',module:'',
    api:'https://commons.apache.org/proper/commons-codec/apidocs/org/apache/commons/codec/binary/Base64.html',
    before:'!isBase64(element) && !Character.isWhitespace(element)',after:'!isBase64(element)',
    spec:{type:'org.apache.commons.codec.binary.Base64',method:'isBase64',mode:'STATIC',
      fields:[field('value',['','abc','Zg==','+/','-_=','A Z',' ','Zm 9v','7','===','?', 'Z@','A.B','Z!'])],
      returns:'boolean',concept:'检查字符串是否只含允许的编码字符，选择不同字符种类和长度',
      requirement:'给定枚举中标准与 URL 安全字母表、空格、补位符和空串均合法。问号、@、点和叹号不合法',
      expected:'value != "?" && value != "Z@" && value != "A.B" && value != "Z!"',count:6}
  }
};
const registry=[];
const save = (path,obj) => writeFileSync(path,JSON.stringify(obj,null,2)+'\n',{flag:'wx'});
for (const [id, sample] of Object.entries(samples)) {
  const repo = join(study,id);
  const git = (args,input) => run('git',['-C',repo,'--no-replace-objects',...args],{input,env:{...process.env,
    GIT_INDEX_FILE:join(repo,'.git','validation.index'), GIT_AUTHOR_NAME:'Audit',GIT_COMMITTER_NAME:'Audit',
    GIT_AUTHOR_EMAIL:'audit@example.invalid',GIT_COMMITTER_EMAIL:'audit@example.invalid'}});
  const {commit,module,spec,before,after}=sample;
  const prefix=module?module+'/':'';
  assert.equal(git(['rev-parse','HEAD']).trim(),commit);
  const entries=git(['ls-tree','-rz',commit,'--',prefix+'src/main/java',prefix+'pom.xml']).split('\0').filter(Boolean);
  assert.ok(entries.every(s=>/^100(?:644|755) blob /.test(s) && !s.includes('/test/')));
  git(['read-tree','--empty']);
  git(['update-index','-z','--index-info'],entries.join('\0')+'\0');
  const tree=git(['write-tree']).trim();
  const base=git(['commit-tree',tree,'-m','Production mirror '+commit]).trim();
  const path=prefix+'src/main/java/'+spec.type.replaceAll('.','/')+'.java';
  const source=git(['cat-file','blob',base+':'+path]);
  assert.equal(source.split(before).length,2);
  const mutated=git(['hash-object','-w','--stdin'],source.replace(before,after)).trim();
  git(['update-index','--cacheinfo','100644,'+mutated+','+path]);
  const target=git(['commit-tree',git(['write-tree']).trim(),'-p',base,'-m','Injected fault']).trim();
  const fixed=git(['commit-tree',tree,'-p',target,'-m','Restore production']).trim();
  git(['update-ref','refs/heads/audit',fixed]);
  git(['symbolic-ref','HEAD','refs/heads/audit']);
  assert.equal(git(['diff','--name-only',base,target]).trim(),path);
  assert.equal(git(['diff','--name-only',base,fixed]).trim(),'');
  assert.equal(git(['rev-parse',commit+':'+prefix+'src/main/java']).trim(),git(['rev-parse',base+':'+prefix+'src/main/java']).trim());
  registry.push({id,repo,catalog:'fixtures/empty-catalog.json'});
  const input={projectId:id,base,target,spec:{...spec,...(module && {module})}};
  const dir=join(study,id+(extra?'-follow':'-proof'));
  mkdirSync(dir,{recursive:true});
  const protocol={time:new Date().toISOString(),freezeId,sample,path,tree,mutated,fixed,input};
  save(join(dir,'protocol.json'),protocol);
  console.log(id,entries.length,fingerprint(JSON.stringify(protocol)));
}
save(join(study,extra?'extra.json':'projects.json'),registry);
