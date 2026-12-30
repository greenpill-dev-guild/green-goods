/**
 * Work Provider
 *
 * Composes the work submission flow into split selection and form contexts.
 *
 * @module providers/work
 */

import React, { useContext } from "react";
import {
  useWorkSubmissionFlow,
  type WorkFormValue,
  type WorkSelectionValue,
} from "../hooks/work/useWorkSubmissionFlow";
import { WorkTab } from "../stores/workFlowTypes";

export { WorkTab };
export type { WorkFormValue, WorkSelectionValue };

const WorkSelectionContext = React.createContext<WorkSelectionValue | null>(null);
const WorkFormContext = React.createContext<WorkFormValue | null>(null);

export function useWorkSelection(): WorkSelectionValue {
  const context = useContext(WorkSelectionContext);
  if (!context) throw new Error("useWorkSelection must be used within a WorkProvider");
  return context;
}

export function useWorkFormContext(): WorkFormValue {
  const context = useContext(WorkFormContext);
  if (!context) throw new Error("useWorkFormContext must be used within a WorkProvider");
  return context;
}

export const WorkProvider = ({ children }: { children: React.ReactNode }) => {
  const { selectionValue, formValue } = useWorkSubmissionFlow();

  return (
    <WorkSelectionContext.Provider value={selectionValue}>
      <WorkFormContext.Provider value={formValue}>{children}</WorkFormContext.Provider>
    </WorkSelectionContext.Provider>
  );
};
