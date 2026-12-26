import { futureDefinitions, futureYears, type FutureKey } from "./fieldDefinitions";
import { activeGoals, type Records } from "./goals";
import type { MoneyKey, MoneySummary } from "./moneySummary";
import { savedRoute } from "./provisionalPlan";
import type { Candidate } from "./documentCandidates";

type Editable=MoneyKey|FutureKey;
type Task={id:"H3"|"H4"|"H5";field:Editable}|{id:"H5";field:"route"}|{id:"H6"}|{id:"H7"}|{id:"H9";goal:Records["goals"][number]};

// The recovery list also contains rejected candidates and archived originals.
export function pendingDocuments(candidates:Candidate[],now=Date.now()) {
  return candidates.some(c=>c.status==="pending" && !c.saved_snapshot && c.expires_at && Date.parse(c.expires_at)>now);
}

// H1, H2 and H8 have a single entry above the shelf. No H10 reminder.
export function homeTasks(m:MoneySummary,month:string,records:Records,documents:boolean) {
  const tasks:Task[]=[];
  const goals=activeGoals(records.goals,month);
  if (documents) tasks.push({id:"H7"});
  const expired=records.goals.filter(g=>g.status==="active" && g.period_end.slice(0,7)<month);
  for (const goal of expired) tasks.push({id:"H9",goal});
  if (m.age===null && !m.income) tasks.push({id:"H3",field:"age"});
  const defs={...m.defs,...futureDefinitions};
  for (const field of Object.keys(defs) as Editable[]) {
    if ((m.f[field].state==="auto" || m.f[field].state==="unconfirmed") && (defs[field].calculated || field==="target_assets" ||
        field==="target_income" || field.startsWith("milestone_"))) tasks.push({id:"H4",field});
  }
  const {key,routes}=savedRoute(m);
  const road=!m.retired && !m.income?.funding && !!m.income && routes.kind!=="unavailable";
  if (road && !key && m.f.route.state!=="undecided" && !m.f.route.directionCodes.includes("undecided"))
    tasks.push({id:"H5",field:"route"});
  function missing(field:Editable) {
    const f=m.f[field];
    if (f.state===null || f.state==="unset") tasks.push({id:"H5",field});
  }
  missing("target_assets");
  for (const year of futureYears) {
    if (!m.income?.funding) missing(`milestone_${year}_income`);
    missing(`milestone_${year}_assets`);
  }
  if (m.income?.funding) tasks.push({id:"H6"});
  return {tasks,goals,review:!records.completed,needsStep:!m.step.current || m.f.next_step.state!=="confirmed",
    needsGoal:!goals.length && !expired.length};
}
