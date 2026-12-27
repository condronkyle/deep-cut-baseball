import {defineConfig,devices} from '@playwright/test';
export default defineConfig({
  testDir:'./e2e',fullyParallel:false,workers:1,timeout:90000,
  expect:{timeout:12000},reporter:[['list'],['json',{outputFile:'test-results/results.json'}]],
  use:{baseURL:process.env.BASE_URL??'http://127.0.0.1:4173',channel:process.env.CI?undefined:'chrome',actionTimeout:12000,navigationTimeout:20000,trace:'retain-on-failure',screenshot:'only-on-failure'},
  webServer:process.env.CI?{command:'npm run start -- --port 4173',url:'http://127.0.0.1:4173/api/health',reuseExistingServer:false,timeout:60000}:undefined,
  projects:[{name:'chromium',use:{...devices['Desktop Chrome']}}],
});
