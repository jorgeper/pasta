// Run from this worktree. Only the new scratch copy receives a local dependency.
import { mkdtempSync, mkdirSync } from "node:fs";
import { resolve,join } from "node:path";
import { tmpdir } from "node:os";
const root=resolve(import.meta.dir,"..");
const kit=resolve(process.argv[2]??"../spacemonkey");
const parent=resolve(process.argv[3]??tmpdir());
const dir=mkdtempSync(join(parent,"scratch-"));
const copy=join(dir,"app");
mkdirSync(copy);
function run(cwd:string,...cmd:string[]) {
  const p=Bun.spawnSync(cmd,{cwd});
  if(!p.success) throw Error(p.stderr.toString());
  return p.stdout.toString().trim();
}
const sha=run(kit,"git","rev-parse","HEAD");
if(run(kit,"git","status","--porcelain")) throw Error("Commit the library first.");
run(root,"git","archive","--format=tar","--output="+join(dir,"app.tar"),"HEAD");
run(copy,"tar","-xf",join(dir,"app.tar"));
const manifest=join(copy,"package.json");
const pkg=await Bun.file(manifest).json();
pkg.dependencies.spacemonkey="file:"+kit.replaceAll("\\","/");
await Bun.write(manifest,JSON.stringify(pkg,null,2));
run(copy,"bun","install");
const entry=Bun.resolveSync("spacemonkey",copy);
for(const file of ["index.ts","core.ts","access.ts","oauth.ts"]) {
  const expected=await Bun.file(join(kit,"src",file)).text();
  if(expected!==await Bun.file(resolve(entry,"..",file)).text()) throw Error("Library mismatch");
}
console.log(JSON.stringify({copy,kit,sha,app:run(root,"git","rev-parse","HEAD")}));
