import {openDatabase,createAccount} from './accounts.mjs'
import {readFileSync} from 'node:fs'
const db=openDatabase(process.env.DATA_DIR||'.var')
try{await createAccount(db,JSON.parse(readFileSync(0,'utf8')),true);console.log('超级管理员已创建')}
catch(e){console.error(e.message);process.exitCode=1}finally{db.close()}
