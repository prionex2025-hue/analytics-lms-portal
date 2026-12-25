// No external database, API, fixture file, or credential is accepted.
const { spawn, execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const { mkdtempSync, readFileSync, rmSync } = require("node:fs");
const { tmpdir } = require("node:os");
const net = require("node:net");
const path = require("node:path");
const bcrypt = require("bcrypt");
const mongoose = require("mongoose");
const { MongoMemoryReplSet } = require("mongodb-memory-server");
const { setTimeout: delay } = require("node:timers/promises");
const students = Number(process.argv[2] || 20);
if (!Number.isInteger(students) || students < 1 || students > 1500) throw new Error("Choose 1 to 1500 students");
const dir = mkdtempSync(path.join(tmpdir(), "lms-load-"));
const random = () => randomBytes(36).toString("hex");
const fixture = random();
const output = (values) => process.stdout.write(JSON.stringify(values) + "\n");
const percentile = (values, q) => values.length ? values.sort((a,b) => a-b)[Math.ceil(q * values.length) - 1] : null;
let repl, redisProcess, server;
async function startRedis(port) {
  const child = spawn("redis-server", ["--port", String(port), "--bind", "127.0.0.1", "--dir", dir, "--appendonly", "yes",
    "--maxmemory-policy", "noeviction", "--save", ""], { stdio: ["ignore", "pipe", "ignore"] });
  for await (const chunk of child.stdout) {
    if (chunk.toString().includes("Ready to accept connections")) return child;
  }
  throw new Error("Local Redis did not start");
}

async function main() {
  const listener = net.createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const port = listener.address().port;
  listener.close();
  redisProcess = await startRedis(port);
  repl = await MongoMemoryReplSet.create({ replSet: { count: 1 }, instanceOpts: [{ args: ["--wiredTigerCacheSizeGB", "0.25"] }] });
  const uri = repl.getUri("lms_load");
  const appPort = net.createServer();
  appPort.listen(0, "127.0.0.1");
  await once(appPort, "listening");
  const apiPort = appPort.address().port;
  appPort.close();
  const origin = "http://127.0.0.1:" + apiPort;
  Object.assign(process.env, {
    NODE_ENV: "test", DOTENV_CONFIG_QUIET: "true", MONGODB_URI: uri, MONGODB_DB_NAME: "lms_load",
    JWT_ACCESS_SECRET: random(), JWT_REFRESH_SECRET: random(), REDIS_URL: "redis://127.0.0.1:" + port,
    FRONTEND_ORIGIN: origin, REDIS_ENABLED: "true", REDIS_QUEUE_ENABLED: "true", TRUST_PROXY: "false",
    WORKER_ENABLED: "true", REDIS_REQUIRED_FOR_READINESS: "true", RATE_LIMIT_DISABLED: "false",
    PASSWORD_RESET_DELIVERY_MODE: "response", RESEND_API_KEY: "",
  });
  process.chdir(dir); // Never read a developer's .env
  await require("node:util").promisify(execFile)(process.execPath, [path.resolve(__dirname, "../mongo/create-indexes.js")], { timeout: 45000 });
  await mongoose.connect(uri, { monitorCommands: true, maxPoolSize: 20, waitQueueTimeoutMS: 5000 });
  const app = require("../../src/app");
  const { redisClient } = require("../../src/config/redis");
  const db = (await require("../../src/models").init()).dbClient;
  const college = await db.college.create({data:{name:"QA",isActive:true}});
  const collegeId = college.id;
  const department = await db.department.create({data:{name:"QA",collegeId}});
  const departmentId = department.id;
  const passwordHash = await bcrypt.hash(fixture, 10);
  const common = {collegeId, departmentId, passwordHash, isActive:true, fullName:"Load User"};
  for (let i = 0; i < 2; i++) await db.admin.create({ data: {...common, email:"admin"+i+"@example.invalid", employeeId:"QA"+i,
    permissions:["view_reports","export_reports"], role:"COLLEGE_ADMIN"}});
  await db.student.createMany({data:Array.from({length:students+2},(_,i)=>({...common, email:"student"+(i+1)+"@example.invalid",
    studentId:"S"+(i+1000), enrollNumber:"E"+(i+1000), role:"STUDENT",year:1,lifecycleStatus:"ACTIVE",studentStatus:"ACTIVE"}))});
  const test = await db.test.create({data:{collegeId,departmentId,title:"QA",subject:"QA",durationMins:20,totalMarks:4,
    assignmentMethod:"everyone",attemptsAllowed:1,instructions:"QA",isPublished:true,status:"LIVE",startsAt:new Date(Date.now()-60000),
    endsAt:new Date(Date.now()+3600000)}});
  const testId = test.id;
  for(let i=1;i<=4;i++) await db.question.create({data:{testId,collegeId,prompt:"Question "+i,type:"MCQ",options:["No","Yes"],
    correctOption:"B",marks:1,order:i}});
  server = app.listen(apiPort,"127.0.0.1");
  await once(server,"listening");
  await redisClient.ping();
  const durations = [];
  mongoose.connection.getClient().on("commandSucceeded", (event) => durations.push(event.duration));
  const started = Date.now();
  const cpu = process.cpuUsage();
  let rss = 0;
  const sample = setInterval(()=>{rss = Math.max(rss,process.memoryUsage().rss);},100);
  const summary = path.join(dir,"summary.json");
  const child = spawn("k6",["run","--quiet",...(process.argv.includes("--campuses") ? ["--local-ips","127.0.0.1-127.0.0.32"] : []),"--summary-export",summary,path.join(__dirname,"isolated.k6.js")],{
    env:{PATH:process.env.PATH,HOME:dir,K6_NO_USAGE_REPORT:"true",LMS_FIXTURE:fixture,LMS_ORIGIN:origin,LMS_TEST:testId,LMS_VUS:String(students)},
    stdio:["ignore","ignore","pipe"]});
  const errors = new Map();
  child.stderr.on("data", chunk=>{
    for(const match of chunk.toString().matchAll(/\b(\w+ HTTP \d+)\b/g)) errors.set(match[1], (errors.get(match[1])||0)+1);
  });
  const [exit] = await once(child,"exit");
  clearInterval(sample);
  const usage = process.cpuUsage(cpu);
  const cpuPct = Math.round((usage.user+usage.system)/((Date.now()-started)*10));
  const metrics = JSON.parse(readFileSync(summary)).metrics;
  const redisBytes = Number((await redisClient.info("memory")).match(/used_memory:(\d+)/)[1]);
  const results = await db.submission.findMany({where:{testId},select:{score:true,status:true}});
  const graded = results.filter((row)=>row.status==="SUBMITTED"&&row.score===4).length;
  let jobs;
  for (let i=0;i<40;i++) {
    jobs=await db.reportJob.findMany({where:{collegeId}});
    if (jobs.length===2 && jobs.every(j=>["COMPLETED","FAILED"].includes(j.status))) break;
    await delay(250);
  }
  const reports=jobs.map(j=>({status:j.status,ms:new Date(j.updatedAt)-new Date(j.createdAt)}));
  output({students,exit,errors:Object.fromEntries(errors),graded,reports,cpuPct,rssMiB:Math.round(rss/1048576),mongoP95:percentile(durations,.95),
    mongoP99:percentile(durations,.99),redisBytes,metrics:Object.fromEntries(Object.entries(metrics).filter(([k])=>
      k.startsWith("lms_") || ["http_req_duration","http_reqs","http_req_failed","checks"].includes(k)))});
  await Promise.all([require("../../src/services/admin-report-queue.service").closeReportQueue(),
    require("../../src/services/super-admin-report-queue.service").closeSuperReportQueue()]);
  if (exit || graded!==students || reports.length!==2 || reports.some(j=>j.status!=="COMPLETED")) process.exitCode=1;
  if (process.argv.includes("--redis-drill")) {
    const stopped = once(redisProcess, "exit");
    redisProcess.kill("SIGTERM");
    await stopped;
    const ready = async () => (await fetch(origin+"/api/ready")).status;
    const down = await ready();
    redisProcess = await startRedis(port);
    for (let i = 0; i < 30 && (await ready()) !== 200; i++) await delay(200);
    const up = await ready();
    output({down,up});
    if(down!==503 || up!==200) process.exitCode=1;
  }
}
main().catch(error=>{
  output({failed:error.name,code:error.code,location:error.stack.split("\n").find(s=>s.includes("isolated.js:"))?.match(/isolated.js:\d+/)?.[0]});
  process.exitCode=1;
}).finally(async()=>{
  server?.close();
  if (redisProcess && redisProcess.exitCode===null) {
    const stopped=once(redisProcess,"exit");
    redisProcess.kill("SIGTERM");
    await stopped;
  }
  await mongoose.disconnect();
  await repl?.stop();
  rmSync(dir,{recursive:true,force:true});
  process.exit(process.exitCode || 0);
});
