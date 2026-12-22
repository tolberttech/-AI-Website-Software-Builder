-- The file revision a build checked. Only that exact revision may be deployed.
ALTER TABLE "Build" ADD COLUMN "rev" INTEGER;
