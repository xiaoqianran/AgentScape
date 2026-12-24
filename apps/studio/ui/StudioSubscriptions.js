// Controller-local synchronous subscription channel. State/revision remains
// owned by each controller; observer isolation is deliberately opt-in elsewhere.
export function createStudioSubscriptions(){
  const listeners=new Set();
  return {
    subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);},
    emit(){for(const listener of listeners)listener();},
    clear(){listeners.clear();}
  };
}
