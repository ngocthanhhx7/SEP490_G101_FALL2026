import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { employeeSchedulingRuntimeModule } from './src/routes/employee-scheduling.routes.js';
import { requestId, errorHandler } from './src/middlewares/http.js';
import { createServer } from '../frontend/node_modules/vite/dist/node/index.js';
const replica = await MongoMemoryReplSet.create({binary:{version:'8.0.34'},replSet:{count:1}});
const connection = await mongoose.createConnection(replica.getUri(),{dbName:'qa897'}).asPromise();
const sitterId=new mongoose.Types.ObjectId();
const actor={_id:sitterId,userId:String(sitterId),roles:['PET_SITTER'],state:'ACTIVE',authEpoch:0};
await connection.collection('users').insertOne(actor);
for(let i=1;i<=22;i++){
 const startAt=new Date(Date.UTC(2026,9,i>=19?30:29,2+i%10));
 await connection.collection('visits').insertOne({sitterId,version:0,startAt,endAt:new Date(+startAt+3600000),state:({22:'CANCELLED',21:'ASSIGNED',20:'IN_PROGRESS',19:'COMPLETED'})[i]||'ASSIGNED',areaCode:i>=21?'DISTRICT_DONG_DA':'DISTRICT_HAI_BA_TRUNG',snapshots:{serviceName:'Ca '+i,serviceAddress:'Fixture',pets:[{id:String(new mongoose.Types.ObjectId()),name:'Mây',species:'DOG'}]}});
}
const mod=employeeSchedulingRuntimeModule({connection,config:{auth:{enabled:true}},clock:Date.now,sessionService:{authenticate:async()=>({...actor,expiresAt:Date.now()+60000}),verifyCsrf:async()=>false},env:{EMPLOYEE_SCHEDULING_ENABLED:'true'}});
const app=express();
app.use(requestId);
app.get(mod.mount+'/assignments',mod.router===null?null:(req,res,next)=>next());
app.use(mod.mount,mod.router,errorHandler(console.error));
const vite=await createServer({root:'../frontend',server:{middlewareMode:true,hmr:false},appType:'mpa'});
app.use(vite.middlewares);
const server=app.listen(5197,'127.0.0.1',()=>console.log('ready'));
async function stop(){server.close();await vite.close();await connection.close();await replica.stop();process.exit()}
process.on('SIGINT',stop);
setTimeout(stop,1200000);
