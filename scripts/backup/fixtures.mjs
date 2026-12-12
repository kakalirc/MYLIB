export function fixtureSource() {
  const files=new Map([['unchanged.txt',Buffer.from('fixture unchanged')],['changed.txt',Buffer.from('fixture first version')]]);
  const versions=new Map([...files.keys()].map(k=>[k,'v1']));
  let dbCounter=0;
  const downloads=[];
  return {
    downloads,files,versions,
    async inventory() {
      return {buckets:[{name:'fixture',id:'fixture',public:false,file_size_limit:null,allowed_mime_types:null}],
        objects:[...files].map(([path,b])=>({bucket:'fixture',path,size:b.length,content_type:'text/plain',etag:versions.get(path)||null,last_modified:'2026-01-01T00:00:00Z',owner_id:null,created_at:null,cache_control:null,user_metadata:null,storage_metadata:null}))};
    },
    async database() {
      dbCounter++;
      const bundle={format:'MYLIB_FULL_BACKUP',version:1,manifest:{format:'MYLIB_FULL_BACKUP',version:1,schema:'public',tables:[{table:'fixture_table',columns:['id','n','value'],row_count:1,excluded_columns:['secret']}]},
        tables:{fixture_table:[{id:'fixture',n:JSON.rawJSON('123456789012345678901234567890'),value:dbCounter}]},consistency:'synthetic'};
      return Buffer.from(JSON.stringify(bundle));
    },
    async download(o){downloads.push(o.path);return files.get(o.path)}
  };
}
export class MemoryStore {
  files=new Map();removed=[];
  async list(){return new Map([...this.files].map(([name,bytes])=>[name,bytes.length]))}
  async get(name){if(!this.files.has(name))throw new Error('Missing test file');return Buffer.from(this.files.get(name))}
  async putNew(name,bytes){if(this.files.has(name))throw new Error('Overwrite attempted');this.files.set(name,Buffer.from(bytes))}
  async remove(name){this.removed.push(name);this.files.delete(name)}
}
