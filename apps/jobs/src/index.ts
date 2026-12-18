import { app } from '@azure/functions';
import './functions/heartbeat.ts';
import './functions/syncMembers.ts';
import './functions/syncMemberBills.ts';
import './functions/syncStateLegislators.ts';
import './functions/syncLegislatorPhotos.ts';
import './functions/syncStateBills.ts';
import './functions/syncTrackedBills.ts';
import './functions/syncMemberCommittees.ts';
import './functions/syncLda.ts';
import './functions/cleanupAuth.ts';
import './functions/maintenance.ts';

app.setup({ enableHttpStream: false });
