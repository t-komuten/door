import { useEffect, useState } from "react";
import { activeGoals, period, type Goal, type GoalService } from "../lib/goals";

// Never silently choose the first of multiple goals. A missing load does not
// mean that the owner has no goals.
export function useGoalChoice(month:string, source?:Goal[]|GoalService, initial?:string|null) {
  const [loaded,setLoaded]=useState<Goal[]|null>();
  const [revision,retry]=useState(0);
  const [chosen,choose]=useState(initial);
  useEffect(()=>{
    if (!source || Array.isArray(source)) return;
    let live=true;
    setLoaded(undefined);
    source.readGoals().then(list=>{if(live) setLoaded(list);},()=>{if(live) setLoaded(null);});
    return ()=>{live=false;};
  },[source,revision]);
  const list=Array.isArray(source)?source:loaded;
  const options=activeGoals(list??[],month);
  const parent=options.length===1?options[0].id:options.find(g=>g.id===chosen)?.id??null;
  const ready=(!source || !!list) && (options.length<2 || !!parent);
  const controls=list===null ? <p role="alert">目標とメモを読み込めませんでした。
    <button type="button" className="mp-link" onClick={()=>retry(n=>n+1)}>もう一度読み込む</button></p> :
    options.length>1 ? <div className="mp-chips" role="group" aria-label="この一歩がつながる先">
      {options.map(g=><button type="button" key={g.id} className="mp-chip" aria-pressed={parent===g.id}
        onClick={()=>choose(g.id)}>{period(g)}の目標　{g.text}</button>)}
    </div> : null;
  return {parent,ready,controls};
}
