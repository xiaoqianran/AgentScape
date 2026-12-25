import {DatabaseSync} from 'node:sqlite';

// Host-supplied private path; SQLite's OS-backed lock dies with its process.
export async function withWorldFileLock(filename,callback){
  const lock=new DatabaseSync(filename);
  try{
    try{lock.exec('BEGIN IMMEDIATE');}
    catch(error){if(error.errcode===5)throw Object.assign(new Error('WORLD_REPOSITORY_BUSY'),{code:'WORLD_REPOSITORY_BUSY',status:409});throw error;}
    return await callback();
  }finally{
    try{lock.close();}catch(error){console.warn('World repository lock cleanup failed',error);}
  }
}
