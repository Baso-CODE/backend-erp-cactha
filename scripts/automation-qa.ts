// Run only from repository root using Bun. No automatic process, cron, or HTTP route.
import 'reflect-metadata';
import 'dotenv/config';
import {readFileSync} from 'node:fs';
import {PrismaService} from '../src/modules/prisma/prisma.service';
import {processAutomationEvent,scanAutomationOverdueTask,createAutomationQaRule,pauseAutomationQaRules,listAutomationQaEvents} from '../src/modules/task/service/automation-executor';
import {automationEnabled} from '../src/modules/task/service/automation-runtime';
async function main(){const [mode,projectId,a,b,c]=process.argv.slice(2);if(process.env.NODE_ENV!=='development'||!automationEnabled())throw Error('Explicit development opt-in required.');if(!projectId||!['seed','process','overdue','pause','list'].includes(mode))throw Error('Usage: seed PROJECT TASK OWNER CONFIG | process PROJECT EVENT | overdue PROJECT TASK | pause PROJECT | list PROJECT');const db=new PrismaService();try{let result:unknown;switch(mode){case 'seed':if(!a||!b||!c)throw Error('Missing seed args');result=await createAutomationQaRule(db,projectId,a,b,JSON.parse(readFileSync(c,'utf8')));break;case 'process':if(!a)throw Error('Missing event id');result=await processAutomationEvent(db,projectId,a);break;case 'overdue':if(!a)throw Error('Missing task id');result=await scanAutomationOverdueTask(db,projectId,a);break;case 'list':result=await listAutomationQaEvents(db,projectId);break;case 'pause':result=await pauseAutomationQaRules(db,projectId);break;}console.log(JSON.stringify(result));}finally{await db.$disconnect();}}
main().catch(e=>{console.error('TA QA failed:',e instanceof Error?e.message:'Unknown error');process.exitCode=1;});
