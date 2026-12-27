import {writeFile} from 'node:fs/promises';
const [accountId,databaseId]=process.argv.slice(2);
if(!/^[a-f0-9]{32}$/i.test(accountId??'')||!/^[a-f0-9-]{36}$/i.test(databaseId??'')){
  console.error('Usage: node scripts/configure-cloudflare.mjs <account-id> <D1-database-id>');
  process.exitCode=1;
}else{
  await writeFile('wrangler.d1.json',JSON.stringify({name:'deep-cut-baseball',account_id:accountId,compatibility_date:'2026-12-24',d1_databases:[{binding:'DB',database_name:'deep-cut-baseball',database_id:databaseId,migrations_dir:'drizzle'}]},null,2)+'\n');
  console.log('Personal Cloudflare account and D1 binding saved. No credential was written.');
}
