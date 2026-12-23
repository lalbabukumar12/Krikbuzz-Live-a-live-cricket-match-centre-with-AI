-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('pending', 'scored', 'void');

-- AlterTable
ALTER TABLE "Prediction" ADD COLUMN     "status" "PredictionStatus" NOT NULL DEFAULT 'pending';
