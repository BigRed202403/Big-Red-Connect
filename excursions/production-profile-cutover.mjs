import {createLegacyProfileDrainCheck} from './legacy-profile-drain.mjs';
import {createProductionProfileMigration} from './production-profile-migration.mjs';
// Only trusted deployment composition may supply readCutoverEvidence.
// Do not expose this function as a public route.
export function createProductionProfileCutover({namespace,loadExistingProfile,authenticateOwner,readCutoverEvidence}={}){
 return createProductionProfileMigration({namespace,loadExistingProfile,authenticateOwner,legacyWritesFenced:createLegacyProfileDrainCheck({readCutoverEvidence})});
}
