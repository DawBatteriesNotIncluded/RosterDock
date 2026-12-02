// Setting up a new company (docs/m7.md): binds the five steps to the board. Every call here is one Settings
// or the Company page already makes: the company and its settings, the connections and their secrets (a
// token goes write-only through PUT /secrets/:name and nowhere else), the planner, and Peter's draft.
import type { PlannerSettings } from "@rosterdock/shared";
import { useEffect, useState, type ReactNode } from "react";
import type { CatalogEntry, Features, PlannerInfo } from "../api/types.ts";
import { useApp } from "../state/store.tsx";
import { consentUrl } from "../views/ConnectionsPanel.tsx";
import { ModelsPanel } from "../views/ModelsPanel.tsx";
import { plannerChoice, plannerOf } from "../views/TeammatesView.tsx";
import {
  addConnector,
  addOwnApi,
  addOwnServer,
  askPeterAgain,
  createdLine,
  leftForSignIn,
  markSetup,
  setupDraft,
  setupStepOf,
  stepBefore,
  type SetupBoard,
  type SetupStep,
} from "./setup.ts";
import {
  ModelsStep,
  NameStep,
  OwnToolForms,
  PurposeStep,
  SetupFrame,
  TeamStep,
  ToolsStep,
} from "./SetupSteps.tsx";

/** Why a call failed, for the place it was asked from. */
const why = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function SetupPage({
  features,
  resume,
  onClose,
}: {
  /** What the board offers the company open now. */
  features: Features;
  /** Carry on with the open company's set-up, where it left off, instead of starting a new company. */
  resume: boolean;
  onClose(): void;
}) {
  const app = useApp();
  const { client, run, refresh } = app;
  // The company this set-up made, or, carrying on, the one that is open (known once the session has loaded).
  const [made, setMade] = useState<{ id: string; name: string } | null>(null);
  const companyId = made?.id ?? (resume ? app.companyId : null);
  const [picked, setPicked] = useState<SetupStep | null>(resume ? null : "name");
  const step: SetupStep | null = picked ?? (companyId ? (setupStepOf(companyId) ?? "purpose") : null);
  const data = companyId && app.data?.company.id === companyId ? app.data : null;
  const company = data?.company ?? made;

  const go = (next: SetupStep) => {
    if (companyId) markSetup(companyId, next);
    setPicked(next);
  };
  const finish = () => {
    if (companyId) markSetup(companyId, null);
    app.go("company");
    onClose();
  };

  // Tools: the catalog, asked once.
  const [catalog, setCatalog] = useState<CatalogEntry[] | null>(null);
  useEffect(() => {
    if (step !== "tools" || catalog) return;
    let alive = true;
    client
      .catalog()
      .then((list) => alive && setCatalog(list))
      .catch((err: unknown) => alive && app.toast(why(err), "bad"));
    return () => {
      alive = false;
    };
  }, [step, catalog, client]);

  // Models: what the board has, and the company's choice of what Peter plans with.
  const [planner, setPlanner] = useState<PlannerInfo | null>(null);
  const [plannerError, setPlannerError] = useState<string | null>(null);
  const [via, setVia] = useState<PlannerSettings["via"] | null>(null);
  const [busy, setBusy] = useState(false);
  const askPlanner = async (again: boolean) => {
    if (!companyId) return;
    setBusy(true);
    try {
      setPlanner(await client.planner(companyId, again));
      setPlannerError(null);
    } catch (err) {
      setPlannerError(why(err));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (step === "models" && companyId && !planner) void askPlanner(false);
  }, [step, companyId]);

  // Peter's draft.
  const [asking, setAsking] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  if (!step || (step !== "name" && !company)) {
    return (
      <SetupFrame step={step ?? "purpose"} company={null} onGo={() => undefined} onLeave={onClose}>
        <span className="hint">Opening the company…</span>
      </SetupFrame>
    );
  }
  if (step === "name" || !companyId || !company) {
    return (
      <SetupFrame step="name" company={null} onGo={() => undefined} onLeave={onClose}>
        <NameStep
          onCreate={async (name) => {
            const co = await run(() => client.createCompany({ name }));
            markSetup(co.id, "purpose");
            setMade({ id: co.id, name: co.name });
            setPicked("purpose");
            await app.reloadSession();
            app.selectCompany(co.id);
          }}
        />
      </SetupFrame>
    );
  }
  const cid = companyId;
  const board: SetupBoard = {
    createConnection: (input) => client.createConnection(cid, input),
    setSecret: (name, value) => client.setSecret(cid, name, value),
    checkConnection: (id) => client.checkConnection(cid, id),
    discoverConnection: (id) => client.discoverConnection(cid, id),
    createOpenApiConnection: (input) => client.createOpenApiConnection(cid, input),
    proposeOrg: () => client.proposeOrg(cid),
    rejectDraft: (id) => client.rejectDraft(cid, id),
  };
  const frame = (children: ReactNode) => (
    <SetupFrame step={step} company={company} onGo={go} onLeave={onClose}>
      {children}
    </SetupFrame>
  );
  if (!data) return frame(<span className="hint">Opening {company.name}…</span>);
  const settings = data.company.settings;
  const purpose = typeof settings.purpose === "string" ? settings.purpose : "";
  const back = stepBefore(step);

  if (step === "purpose") {
    return frame(
      <PurposeStep
        company={company}
        saved={purpose}
        onSkip={() => go("tools")}
        onSave={async (text) => {
          if (text !== purpose) {
            await run(() => client.updateCompany(cid, { settings: { ...settings, purpose: text } }));
            await refresh();
          }
          go("tools");
        }}
      />,
    );
  }

  if (step === "tools") {
    /** Run a change, load the company again, and say why not when it was refused. */
    const change = async (fn: () => Promise<unknown>): Promise<string | null> => {
      let refused: string | null = null;
      try {
        await fn();
      } catch (err) {
        refused = why(err);
      }
      await refresh();
      return refused;
    };
    return frame(
      <ToolsStep
        connections={data.connections}
        catalog={catalog}
        features={features}
        onAddWeb={() => change(() => client.createConnection(cid, { name: "web", kind: "web" }))}
        onAdd={async (entry, form, secret) => {
          const refused = await addConnector(board, entry, form, secret, features.oauth);
          await refresh();
          return refused;
        }}
        onSignIn={(connection) =>
          change(async () => {
            const { url } = await client.startOAuth(cid, connection.id);
            // The consent page comes back to the board, and the set-up carries on from this step.
            const consent = consentUrl(url);
            leftForSignIn(cid);
            window.location.assign(consent);
          })
        }
        ownForms={
          <OwnToolForms
            features={features}
            onAddServer={async (input) => {
              const done = await addOwnServer(board, input);
              await refresh();
              return done;
            }}
            onAddApi={async (input) => {
              const done = await addOwnApi(board, input);
              await refresh();
              return done;
            }}
            onPreview={(spec) => client.previewOpenApi(cid, spec)}
            // The one value the board takes: under its name, write-only, and only where it keeps values.
            {...(features.oauth
              ? {
                  onSetSecret: async (name: string, value: string) => {
                    try {
                      await run(() => client.setSecret(cid, name, value));
                      return true;
                    } catch {
                      return false;
                    }
                  },
                }
              : {})}
          />
        }
        onBack={() => go(back ?? "purpose")}
        onContinue={() => go("models")}
      />,
    );
  }

  if (step === "models") {
    const saved = plannerOf(settings);
    const chosen = via ?? saved.via;
    return frame(
      <ModelsStep
        info={planner}
        error={plannerError}
        via={chosen}
        busy={busy}
        onPick={setVia}
        onCheckAgain={() => void askPlanner(true)}
        onBack={() => go(back ?? "tools")}
        onContinue={async () => {
          if (chosen !== saved.via) {
            setBusy(true);
            try {
              const planner = plannerChoice({ ...saved, via: chosen });
              await run(() => client.updateCompany(cid, { settings: { ...settings, planner } }));
              await refresh();
            } catch {
              return;
            } finally {
              setBusy(false);
            }
          }
          go("team");
        }}
        ownProviders={
          <ModelsPanel
            data={data}
            canEdit
            features={features}
            load={() => client.modelProviders(cid)}
            loadSecrets={() => client.secrets(cid)}
            setSecret={(name, value) => run(() => client.setNewSecret(cid, name, value), `${name} set.`)}
            replaceSecret={(name, value) => run(() => client.setSecret(cid, name, value), `${name} set.`)}
            checkNew={(input) => run(() => client.checkNewModelProvider(cid, input))}
            create={(input) => run(() => client.createModelProvider(cid, input), `${input.label} added.`)}
            update={(id, input) => run(() => client.updateModelProvider(cid, id, input))}
            remove={(id) => run(() => client.deleteModelProvider(cid, id), "Provider removed.")}
            check={(id) => run(() => client.checkModelProvider(cid, id))}
            loadPrices={() => client.prices(cid)}
            savePrice={(input) => run(() => client.savePrice(cid, input), "Price saved.")}
            deletePrice={(id) => run(() => client.deletePrice(cid, id), "Price removed.")}
            fillListPrices={(providerId) => run(() => client.fillListPrices(cid, providerId))}
            loadBoardModels={(again) => client.planner(cid, again)}
          />
        }
      />,
    );
  }

  const draft = setupDraft(data.drafts);
  return frame(
    <TeamStep
      company={company}
      purpose={purpose}
      connected={data.connections.filter((c) => c.enabled).map((c) => c.name)}
      draft={draft}
      asking={asking}
      accepting={accepting}
      refusal={refusal}
      onGo={go}
      onFinishWithout={finish}
      onAsk={async () => {
        setAsking(true);
        setRefusal(null);
        try {
          setRefusal(await askPeterAgain(board, draft));
        } finally {
          await refresh();
          setAsking(false);
        }
      }}
      onAccept={async () => {
        if (!draft) return;
        setAccepting(true);
        setRefusal(null);
        try {
          const done = await client.acceptDraft(cid, draft.id);
          await refresh();
          app.toast(
            `${createdLine(done.outcome?.departments.length ?? 0, done.outcome?.teammates.length ?? 0)} Hand Peter a goal.`,
          );
          finish();
        } catch (err) {
          setRefusal(why(err));
          await refresh();
        } finally {
          setAccepting(false);
        }
      }}
    />,
  );
}
