import { test,expect } from "bun:test";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { type Caller, open } from "spacemonkey";
import { testDef } from "./pasta.ts";
import { enablePersonalPots } from "../src/access.ts";

test("personal pots bind the chosen role to a new pot and its original membership",async()=>{
  const home=mkdtempSync(join(tmpdir(),"personal-pot-"));
  const def=testDef({dataDir:home,admin:"root"});
  const c:Caller={kind:"person",person:{id:"root",role:"member"}};
  let app=await open(def,home);
  const change=(request:object)=>app.core.callNow(c,"admin.change",{request:JSON.stringify(request)});
  const create={op:"createForMe",name:"Demo",role:"Text author"};
  const add={op:"assign",name:"Text author",subject:"root",resources:["demo"]};
  try {
    expect(()=>change(create)).toThrow();
    change({op:"resource",name:"Private",members:["other"]});
    app.stop();
    enablePersonalPots(def.permissions!);
    app=await open(def,home);
    expect(()=>change({...create,name:"PrIvate!"})).toThrow();
    expect(()=>change({op:"resource",name:"private",members:["root"]})).toThrow();
    expect(()=>change({...add,resources:["private"]})).toThrow();
    expect(app.core.allowed(c,"items.read","private")).toBe(false);
    change({...create,name:"Read only",role:"Viewer"});
    expect(()=>change({...add,resources:["read-only"]})).toThrow();
    expect(app.core.allowed(c,"items.read","read-only")).toBe(true);
    expect(app.core.allowed(c,"items.createText","read-only")).toBe(false);
    change(create);
    expect(()=>change(create)).toThrow();
    expect(app.core.allowed(c,"items.createText","demo")).toBe(true);
    expect(app.core.allowed(c,"items.delete","demo")).toBe(false);
    change({op:"role",name:"Custom",actions:["items.delete"]});
    expect(()=>change({...add,name:"Custom"})).toThrow();
    app.stop();
    app=await open(def,home);
    change({...add,op:"remove"});
    expect(app.core.allowed(c,"items.read","demo")).toBe(false);
    change(add);
    expect(app.core.allowed(c,"items.read","demo")).toBe(true);
    change({op:"resource",name:"demo",members:["other"]});
    app.core.callNow({kind:"owner"},"admin.change",{request:JSON.stringify({op:"resource",name:"demo",members:["root"]})});
    expect(()=>change(add)).toThrow();
    expect(app.core.allowed(c,"items.read","demo")).toBe(false);
  } finally {app.stop();rmSync(home,{recursive:true,force:true});}
});

test("roles on managed pots cover page, individual IDs, uploads, bulk operations, retries and restart",async()=>{
  const home=mkdtempSync(join(tmpdir(),"pot-access-"));
  const def=testDef({dataDir:home,admin:"root"});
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
    // The first paint and subsequent reloads must agree, including move destinations.
    const boot = async (id:string) => {
      const html=await (await ask(id,"/pot/demo")).text();
      return JSON.parse(/id="boot">(.+?)<\/script>/s.exec(html)![1]!);
    };
    const hints = async (id:string,space:string) => {
      const res=await ask(id,"/api/items?space="+space+"&access=1");
      return (await res.json() as {access:{actions:string[];moveTo:string[]}}).access;
    };
    const writer={actions:["items.read","items.createText"],moveTo:[]};
    const viewer={actions:["items.read"],moveTo:[]};
    expect((await boot("a")).access).toEqual(writer);
    expect(await hints("a","demo")).toEqual(writer);
    expect((await boot("b")).access).toEqual(viewer);
    expect(await hints("b","demo")).toEqual(viewer);
    expect((await hints("a","mine")).moveTo).toEqual([]);
    admin({op:"role",name:"Mover",actions:["items.move"]});
    give("a","Mover");
    expect((await hints("a","mine")).moveTo).toEqual(["demo"]);
    expect((await hints("a","demo")).actions).toContain("items.move");
    give("a","Mover","demo","remove");
    expect((await hints("a","mine")).moveTo).toEqual([]);
    expect((await ask("a","/api/items?space=demo&name=image.png","image")).status).toBe(403);
    expect((await ask("b","/api/items?space=demo","text")).status).toBe(403);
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

test("a move is checked at both ends, events reach only those who may read the pot, and a pot is not there for someone outside it",async()=>{
  const home=mkdtempSync(join(tmpdir(),"pot-ends-"));
  const def=testDef({dataDir:home,admin:"root"});
  const app=await open(def,home);
  const person=(id:string):Caller=>({kind:"person",person:{id,role:"member"}});
  const admin=(data:object)=>app.core.callNow(person("root"),"admin.change",{request:JSON.stringify(data)});
  const give=(subject:string,name:string,pot:string,op="assign")=>admin({op,subject,name,resources:[pot]});
  const ask=(id:string,path:string)=>app.fetch(new Request("http://localhost"+path,{headers:{"tailscale-user-login":id}}));
  const call=(id:string,m:string,i:object)=>app.core.call(person(id),m,i);
  try{
    admin({op:"resource",name:"Demo",members:["a","b"]});
    admin({op:"resource",name:"Private",members:["a","other"]});
    admin({op:"role",name:"Mover",actions:["items.read","items.move"]});
    give("a","Text author","demo");give("a","Mover","demo");give("a","Viewer","private");give("b","Viewer","demo");
    const made=await call("a","text.add",{pot:"demo",request:crypto.randomUUID(),text:"to be moved"}) as {id:string};
    // Allowed to move out of Demo is not allowed to move into Private.
    await expect(call("a","move",{id:made.id,to:"private"})).rejects.toThrow();
    expect(await call("b","text.list",{pot:"demo"})).toHaveLength(1);
    // What changed in a pot is told only to those who may read it.
    const told=(id:string,pot?:string)=>def.permissions!.event!(app.core,person(id),{type:"changed",...(pot?{pot}:{})});
    expect([told("b","demo"),told("b","private"),told("other","private"),told("other","demo"),told("b")]).toEqual([true,false,false,false,true]);
    give("other","Viewer","private");
    expect(told("other","private")).toBe(true);
    give("a","Mover","private");
    await call("a","move",{id:made.id,to:"private"});
    expect(await call("b","text.list",{pot:"demo"})).toHaveLength(0);
    expect(await call("other","text.read",{pot:"private"})).toMatchObject({text:"to be moved"});
    // Someone outside a pot is told there is none; the administrator, who made it, sees nothing in it either.
    expect((await ask("other","/pot/demo")).status).toBe(404);
    expect((await ask("b","/pot/private")).status).toBe(404);
    expect((await ask("root","/pot/demo")).ok).toBe(false);
  }finally{app.stop();rmSync(home,{recursive:true,force:true});}
});
