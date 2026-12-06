import { app } from '@azure/functions';
import './functions/heartbeat.ts';
import './functions/syncMembers.ts';
import './functions/syncMemberBills.ts';

app.setup({ enableHttpStream: false });
