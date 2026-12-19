import { test,expect } from "bun:test";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { type Caller, open } from "spacemonkey";
import { pastaDef } from "../src/app.ts";

test("roles on managed pots cover page, individual IDs, uploads, bulk operations, retries and restart",async()=>{
  const home=mkdtempSync(join(tmpdir(),"pot-access-"));
  const def=pastaDef({dataDir:home,admin:"root"});
  let app=await open(def,home);
  const person=(id:string):Caller=>({kind:"person",person:{id,role:"member"}});
  const admin=(data:object)=>app.core.callNow(person("root"),"admin.change",{request:JSON.stringify(data)});
  const ask=(id:string,path:string,body?:string)=>app.fetch(new Request("http://localhost"+path,{
    headers:{"tailscale-user-login":id},method:body?"POST":"GET",body}));
  const call=(id:string,m:string,i:object)=>app.core.call(person(id),m,i);
  try{
    admin({op:"resource",name:"Demo",members:["a","b"]});
    admin({op:"resource",name:"Private",members:["other"]});
    const give=(subject:string,name:string,pot="demo",op="assign")=>admin({op,subject,name,resources:[pot]});
    give("a","Text author");give("b","Viewer");give("other","Text author","private");
    give("b","Text author","private");
    const item=await call("other","add",{space:"private",text:"private marker"}) as {id:string};
    const payload={pot:"demo",request:crypto.randomUUID(),text:"branch trial 42"};
    const made=await call("a","text.add",payload);
    expect(await call("a","text.add",payload)).toEqual(made);
    expect(await call("b","text.list",{pot:"demo"})).toHaveLength(1);
    expect(await call("b","text.read",{pot:"demo"})).toMatchObject({text:payload.text});
    for(const [m,i] of [["text.add",payload],["text.read",{pot:"demo",id:item.id}],["get",{id:item.id}],
      ["clear",{space:"demo"}],["delete",made],["archive",made],["link",made],["move",{...made as object,to:"all"}]] as const)
      await expect(call("b",m,i as object)).rejects.toThrow();
    expect((await ask("b","/pot/demo","no")).status).toBe(403);
    expect((await ask("b","/pot/demo/raw")).status).toBe(200);
    expect((await ask("a","/pot/demo","\0binary")).status).toBe(403);
    expect((await ask("b","/api/items/"+item.id+"/raw")).ok).toBe(false);
    expect((await ask("b","/pot/private")).ok).toBe(false);
    expect((await ask("root","/pot/demo")).ok).toBe(false);
    expect(await call("b","list",{space:"demo"})).toHaveLength(1);
    expect(await call("b","add",{space:"mine",text:"personal"})).toMatchObject({owner:"b"});
    const agent:Caller={kind:"agent",name:"old"};
    await expect(app.core.call(agent,"add",{space:"demo",text:"no"})).rejects.toThrow();
    expect(await app.core.call(agent,"add",{space:"all",text:"yes"})).toMatchObject({owner:""});
    expect(await call("other","raw",{id:item.id})).toBe("private marker");
    give("a","Text author","demo","remove");
    expect((await ask("a","/pot/demo")).status).toBe(403);
    expect((await ask("a","/pot/demo/raw")).status).toBe(403);
    app.stop();app=await open(def,home);
    expect(await call("b","text.read",{pot:"demo"})).toMatchObject({text:payload.text});
    await expect(call("a","text.add",payload)).rejects.toThrow();
    give("a","Text author");
    expect(await call("a","text.add",payload)).toEqual(made);
    expect(await call("a","text.list",{pot:"demo"})).toHaveLength(1);
    expect(JSON.stringify(app.core.db.query("SELECT * FROM sm_audit").all())).not.toContain(payload.text);
  }finally{app.stop();rmSync(home,{recursive:true,force:true});}
});
