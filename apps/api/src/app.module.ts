import { Module } from "@nestjs/common";
import { AccessPolicyService } from "./access/access-policy.service.js";
import { AccountsController } from "./accounts/accounts.controller.js";
import { CenterSetupController } from "./accounts/center-setup.controller.js";
import { AccountsService } from "./accounts/accounts.service.js";
import { MeController } from "./accounts/me.controller.js";
import { SessionGuard } from "./auth/session.guard.js";
import { CasesController } from "./cases/cases.controller.js";
import { HealthController } from "./health/health.controller.js";
import { InvitationsController } from "./invitations/invitations.controller.js";
import { InvitationsService } from "./invitations/invitations.service.js";

import { PeopleCasesController } from "./operations/people-cases.controller.js";
import { PeopleCasesService } from "./operations/people-cases.service.js";
import { PublicCatalogController } from "./agenda/public-catalog.controller.js";
import { CatalogController } from "./agenda/catalog.controller.js";
import { CatalogService } from "./agenda/catalog.service.js";

import { AppointmentsController } from "./agenda/appointments.controller.js";
import { AppointmentsService } from "./agenda/appointments.service.js";

import { ClinicalController } from "./clinical/clinical.controller.js";
import { ClinicalCoordinationService } from "./clinical/clinical-coordination.service.js";
import { NoteTemplatesService } from "./clinical/note-templates.service.js";
import { ClinicalRecordsService } from "./clinical/clinical-records.service.js";
import { CopilotController } from "./clinical/copilot.controller.js";
import { CopilotService } from "./clinical/copilot.service.js";
import { ConsentsService } from "./clinical/consents.service.js";
import { DocumentsService } from "./clinical/documents.service.js";
import { PracticesService } from "./clinical/practices.service.js";

import { EconomyController } from "./economy/economy.controller.js";
import { EconomyService } from "./economy/economy.service.js";
import { PublicRightsController } from "./rights/public-rights.controller.js";
import { RightsController } from "./rights/rights.controller.js";
import { RightsService } from "./rights/rights.service.js";
import { PortalController } from "./portal/portal.controller.js";
import { PortalService } from "./portal/portal.service.js";

@Module({
  controllers: [PublicRightsController, RightsController, HealthController, MeController, CasesController, AccountsController, InvitationsController, CenterSetupController,
    PeopleCasesController, CatalogController, PublicCatalogController, AppointmentsController, ClinicalController, CopilotController, EconomyController, PortalController],
  providers: [RightsService, SessionGuard, AccessPolicyService, AccountsService, InvitationsService, PeopleCasesService, CatalogService, AppointmentsService,
    ClinicalCoordinationService, ClinicalRecordsService, NoteTemplatesService, CopilotService, ConsentsService, DocumentsService, PracticesService, EconomyService, PortalService],
})
export class AppModule {}
