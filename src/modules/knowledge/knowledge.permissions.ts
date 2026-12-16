import { AccessScope } from '@prisma/client';
import { definePermissions } from '../rbac/dto/permission-registry.types';
export const permissions = definePermissions([
  {code:'knowledge.read',module:'knowledge',action:'read',description:'Melihat knowledge base internal',allowedScopes:[AccessScope.ALL]},
  {code:'knowledge.write',module:'knowledge',action:'write',description:'Membuat dan mengubah dokumen dan folder internal',allowedScopes:[AccessScope.ALL]},
  {code:'knowledge.archive',module:'knowledge',action:'archive',description:'Mengarsipkan dan memulihkan dokumen internal',allowedScopes:[AccessScope.ALL]},
]);
