import { useEffect, type ReactNode } from "react";
import { Server, X } from "lucide-react";
import type { RelayStatus } from "../../utils/relayDiscovery";

interface SettingsSheetProps {
  open: boolean;
  onClose: () => void;
  backendStatus: RelayStatus;
  onOpenBackendConnection: () => void;
  /** Playlist manager and the settings view. */
  children: ReactNode;
}

const statusText: Record<RelayStatus, string> = {
  available: "Ligado",
  checking: "A verificar…",
  unknown: "A verificar…",
  unavailable: "Sem ligação",
};

/** Side sheet that holds what used to crowd the main screen. */
export const SettingsSheet = ({ open, onClose, backendStatus, onOpenBackendConnection, children }: SettingsSheetProps) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Definições e listas"
        className="panel-scroll flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto border-l border-white/10 bg-slate-950 p-4"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center gap-2">
          <h2 className="mr-auto text-lg font-semibold text-slate-50">Definições e listas</h2>
          <button type="button" className="btn h-11 w-11 justify-center p-0" aria-label="Fechar" onClick={onClose}>
            <X size={18} />
          </button>
        </div>
        <button type="button" className="btn h-12 justify-between" onClick={onOpenBackendConnection}>
          <span className="inline-flex items-center gap-2">
            <Server size={16} />
            Ligação ao leitor
          </span>
          <span className={backendStatus === "available" ? "text-emerald-300" : "text-amber-300"}>
            {statusText[backendStatus]}
          </span>
        </button>
        {children}
      </div>
    </div>
  );
};
