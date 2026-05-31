import mongoose from "mongoose";
import { config, logger } from "../shared/config";
import { ensureCollection } from "../shared/utils";
import { ragEvaluationService } from "../modules/evaluation";

const run = async () => {
  await mongoose.connect(config.mongodb.uri, { serverSelectionTimeoutMS: 5000 });
  await ensureCollection();

  const report = await ragEvaluationService.runEvaluation();
  console.log(JSON.stringify(report, null, 2));

  await mongoose.disconnect();

  if (report.status === "failed") {
    process.exitCode = 1;
  }
};

run().catch(async (error) => {
  logger.error(`RAG evaluation failed: ${ error.stack || error.message }`);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
