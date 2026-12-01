/**
 * M02: server-only map from a custom-field / workflow entity to the Mongoose model holding its records.
 * `project` and `task` return null until M03 creates those models.
 */
import type { Model } from "mongoose";

import CatalogueItem from "@/db/models/Catelogue";
import Client from "@/db/models/Client";
import Invoice from "@/db/models/Invoice";
import Quote from "@/db/models/Quote";
import Supplier from "@/db/models/Supplier";

import type { CustomFieldEntity } from "./constants";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyModel = Model<any>;

export function recordModelFor(entity: CustomFieldEntity): AnyModel | null {
  switch (entity) {
    case "client":
      return Client as AnyModel;
    case "supplier":
      return Supplier as AnyModel;
    case "catalogue":
      return CatalogueItem as AnyModel;
    case "quote":
      return Quote as unknown as AnyModel;
    case "invoice":
      return Invoice as unknown as AnyModel;
    default:
      return null;
  }
}
