// Local encrypted files copied into an existing OneDrive sync root.
// The sync client (not this program) uploads them to Microsoft's cloud.
import {mkdir,realpath,lstat,readdir,readFile,copyFile,open,rm} from 'node:fs/promises';
import {constants} from 'node:fs';
import {join,resolve,dirname,basename} from 'node:path';
import {randomUUID} from 'node:crypto';
const SAFE=/^(?:snap-\d{4}-\d{2}-\d{2}|(?:blob|db)-[a-f0-9]{64})\.enc$/;
const FOLDERS=new Set(['MYLIB-Encrypted-Backups-Verified','MYLIB-Backup-Integration-Test']);
const same=(a,b)=>process.platform==='win32'?a.toLowerCase()===b.toLowerCase():a===b;
export class LocalOneDriveStore {
  static async create(root,folder='MYLIB-Encrypted-Backups-Verified') {
    if(!root||!FOLDERS.has(folder))throw new Error('Invalid local OneDrive destination');
    const base=await realpath(resolve(root));
    if(!(await lstat(base)).isDirectory())throw new Error('OneDrive root is not a directory');
    const dest=join(base,folder);
    await mkdir(dest,{recursive:true});
    const info=await lstat(dest),actual=await realpath(dest);
    if(!info.isDirectory()||info.isSymbolicLink()||!same(dirname(actual),base)||!same(basename(actual),folder))throw new Error('Backup destination is not a direct OneDrive folder');
    return new LocalOneDriveStore(actual);
  }
  constructor(folder){this.folder=folder}
  path(name){if(!SAFE.test(name))throw new Error('Invalid backup filename');return join(this.folder,name)}
  async regular(name) {
    const path=this.path(name),info=await lstat(path);
    if(!info.isFile()||info.isSymbolicLink())throw new Error('Backup file is not a regular file');
    const actual=await realpath(path);
    if(!same(dirname(actual),this.folder)||!same(basename(actual),name))throw new Error('Unexpected backup path');
    return {path,info};
  }
  async list() {
    const list=new Map();
    for(const e of await readdir(this.folder,{withFileTypes:true})){
      // A conflicting copy of a backup name indicates multiple writers or sync
      // conflicts. Fail closed; do not silently create another history.
      if(!SAFE.test(e.name)){
        if(/^(snap-|blob-|db-)/i.test(e.name))throw new Error('OneDrive backup filename conflict; resolve before continuing');
        continue;
      }
      const {info}=await this.regular(e.name);
      if(!Number.isSafeInteger(info.size)||list.has(e.name))throw new Error('Invalid local backup file');
      list.set(e.name,info.size);
    }
    return list;
  }
  async get(name){return readFile((await this.regular(name)).path)}
  async putNew(name,bytes){
    const dest=this.path(name),tmp=join(this.folder,'.mylib-pending-'+randomUUID());
    // Stage encrypted bytes, then use an exclusive copy (never overwrite).
    // If interrupted, a partial committed-looking file causes a fail-closed check,
    // never pruning or silently replacing a previous recovery point.
    try{
      const handle=await open(tmp,'wx',0o600);
      try{await handle.writeFile(bytes);await handle.sync()}finally{await handle.close()}
      await copyFile(tmp,dest,constants.COPYFILE_EXCL);
      const committed=await open(dest,'r+');
      try{await committed.sync()}finally{await committed.close()}
    }finally{await rm(tmp,{force:true}).catch(()=>{})}
  }
  async remove(name){await rm((await this.regular(name)).path)}
  // The Windows runtime compilation checker was retired. Local existence
  // alone never establishes that bytes are recoverable from OneDrive cloud.
  async confirmSynced() { return false; }
}
