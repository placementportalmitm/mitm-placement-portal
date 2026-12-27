"use client";
import { createContext, useContext } from "react";
import type { LearningContext } from "@/lib/programme-learning";

export const ProgrammeContext = createContext<LearningContext>(null);
export const useProgramme = () => useContext(ProgrammeContext);
