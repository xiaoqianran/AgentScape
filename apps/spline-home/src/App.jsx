import styles from "./App.module.css";
import UserSidebar from "./components/UserSidebar.jsx";
import CreateActions from "./components/CreateActions.jsx";
import HomeRecents from "./components/HomeRecents.jsx";
import HomeHero from "./components/HomeHero.jsx";
import ConceptDesign from "./components/ConceptDesign.jsx";
import GeneratePage from "./components/GeneratePage.jsx";
import SceneEditor from "./components/SceneEditor.jsx";
import DesignEditor from "./components/DesignEditor.jsx";
import FilesPage from "./components/FilesPage.jsx";
import TemplatesPage from "./components/TemplatesPage.jsx";
import CommunityPage from "./components/CommunityPage.jsx";
import AcademyPage from "./components/AcademyPage.jsx";
import ArenaPage from "./components/ArenaPage.jsx";
import { WorkspaceMenu, InboxPanel, NewProjectModal, ImportModal, useModalFocus } from "./components/Dialogs.jsx";
import { IconSearch, IconClose } from "./components/icons.jsx";
import { workspace, recents, routeTitles, importAccept, paintThumb } from "./data/home.js";
import { loadAuthoringRecents } from "./data/localDrafts.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const ROUTES = ["home", "scene", "design", "generate", "files", "templates", "community", "academy", "arena"];

function readRoute() {
  const raw = (typeof location !== "undefined" && location.hash.replace(/^#\/?/, "")) || "home";
  return ROUTES.includes(raw) ? raw : "home";
}

function View({ active, children, label }) {
  return (
    <div
      className={`${styles.view}${active ? ` ${styles.viewActive}` : ""}`}
      data-view={label}
      data-active={active ? "1" : "0"}
      aria-hidden={!active}
    >
      {children}
    </div>
  );
}

function SearchThumb({ art }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) paintThumb(ref.current, art);
  }, [art]);
  return (
    <span className={styles.searchThumb}>
      <canvas ref={ref} className={styles.searchThumbArt} aria-hidden="true" />
    </span>
  );
}

export default function App() {
  const [route, setRoute] = useState(readRoute);
  const [mcpVisible, setMcpVisible] = useState(true);
  const [toast, setToast] = useState("");
  const [toastOn, setToastOn] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [overlay, setOverlay] = useState(null);
  const [sceneFile, setSceneFile] = useState("Spline 3D Starter File");
  const [designFile, setDesignFile] = useState("Hana starter file");
  const [authoringRecents, setAuthoringRecents] = useState([]);
  const importRef = useRef(null);
  const searchRef = useRef(null);
  const toastTimer = useRef(null);
  useModalFocus(searchRef, overlay === "search");

  const showToast = useCallback((message) => {
    setToast(message);
    setToastOn(true);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastOn(false), 1600);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  const closeOverlay = useCallback(() => setOverlay(null), []);
  const onRoute = useCallback((next) => {
    if (!ROUTES.includes(next)) next = "home";
    closeOverlay();
    if (location.hash !== `#/${next}`) {
      window.history.pushState(null, "", `#/${next}`);
    }
    setRoute(next);
  }, [closeOverlay]);

  useEffect(() => {
    const syncLocation = () => {
      setRoute(readRoute());
      closeOverlay();
    };
    window.addEventListener("hashchange", syncLocation);
    window.addEventListener("popstate", syncLocation);
    return () => {
      window.removeEventListener("hashchange", syncLocation);
      window.removeEventListener("popstate", syncLocation);
    };
  }, [closeOverlay]);

  useEffect(() => {
    let disposed = false;
    void loadAuthoringRecents()
      .then((files) => {
        if (!disposed) setAuthoringRecents(files);
      })
      .catch((error) => {
        // Built-in examples remain available when IndexedDB is unavailable.
        console.warn('[Home] 本地草稿列表加载失败', error);
      });
    return () => {
      disposed = true;
    };
  }, []);

  const openSearch = useCallback(() => {
    setSearchQuery("");
    setOverlay("search");
  }, []);

  useEffect(() => {
    const onShortcut = (event) => {
      if (event.isComposing) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        // A modal already owns focus; never open a second independent trap.
        if (overlay === "newProject" || overlay === "import" || overlay === "search") return;
        openSearch();
      }
      if (event.key === "Escape") closeOverlay();
    };
    window.addEventListener("keydown", onShortcut);
    return () => window.removeEventListener("keydown", onShortcut);
  }, [overlay, openSearch, closeOverlay]);

  const togglePanel = useCallback((name) => {
    setOverlay((cur) => (cur === name ? null : name));
  }, []);

  const onCreate = (action) => {
    if (action === "scene") {
      setSceneFile("Spline 3D Starter File");
      onRoute("scene");
    } else if (action === "design") {
      setDesignFile("Hana starter file");
      onRoute("design");
    } else if (action === "generate") onRoute("generate");
    else if (action === "import") setOverlay("import");
  };

  const createProject = (name) => {
    const params = new URLSearchParams({ authoring: "new", draftName: name });
    window.location.assign(`/studio/?${params}`);
  };

  const openFile = (fileOrName) => {
    const file = typeof fileOrName === "string" ? { name: fileOrName } : fileOrName;
    if (file?.kind === "authoring" && file.authoringId) {
      const params = new URLSearchParams({ authoring: file.authoringId, page: "world" });
      window.location.assign(`/studio/?${params}`);
      return;
    }

    const name = file?.name || "";
    if (name.includes("Hana")) {
      setDesignFile(name);
      onRoute("design");
    } else if (name.includes("Starter") || name.includes("Mini Room") || name === "Untitled") {
      setSceneFile(name);
      onRoute("scene");
    } else {
      showToast(`Opening “${name}”…`);
    }
  };

  const isShell = route === "home" || route === "files" || route === "templates" || route === "community" || route === "academy";
  const recentFiles = useMemo(() => [...authoringRecents, ...recents], [authoringRecents]);

  const query = searchQuery.trim().toLowerCase();
  const matches = recentFiles.filter((file) => !query || file.name.toLowerCase().includes(query));
  const searchGroups = query
    ? [{ id: "results", label: "RESULTS", items: matches }]
    : [
        { id: "previous", label: "PREVIOUS 30 DAYS", items: matches.filter((f) => f.group === "previous") },
        { id: "older", label: "OLDER", items: matches.filter((f) => f.group === "older") },
      ].filter((g) => g.items.length > 0);

  return (
    <div className={styles.pageContainer}>
      <div className={`${styles.sidebarHost} ${isShell ? "" : styles.sidebarHidden}`}>
        <UserSidebar
          route={route}
          onRoute={onRoute}
          onToast={showToast}
          onSearch={openSearch}
          mcpVisible={mcpVisible}
          onDismissMcp={() => {
            setMcpVisible(false);
            showToast("Dismissed MCP card");
          }}
          onWorkspaceClick={() => togglePanel("workspace")}
          onInbox={() => togglePanel("inbox")}
          onNewProject={() => setOverlay("newProject")}
        />
      </div>

      <div className={styles.relativeContainer}>
        {/* Keep heavy views mounted so WebGL / layout stay warm */}
        <View active={isShell} label="home">
          <div className={styles.content}>
            <header className={styles.pageHeader}>
              <h2 className={styles.pageTitle}>{routeTitles[route] || routeTitles.home}</h2>
              <CreateActions onAction={onCreate} />
            </header>
            <div className={styles.page} data-shell-content>
              {route === "home" ? (
                <>
                  <div className={styles.homeCol}>
                    <h1 className={styles.welcome}>Welcome back, {workspace.user}</h1>
                    <section className={styles.startLinks} aria-label="Get started with AgentScape">
                      <a className={styles.studioLink} href="/studio/">
                        <strong>Open Studio</strong>
                        <span>Build, edit and save your 3D worlds.</span>
                      </a>
                      <a className={styles.starterLink} href="/starter/">
                        <strong>Try Starter</strong>
                        <span>Pick up, place and save objects in a guided world.</span>
                      </a>
                    </section>
                    <HomeRecents
                      files={recentFiles}
                      onOpen={openFile}
                      onViewAll={() => onRoute("files")}
                      onTrash={() => showToast("Trash — 2 files")}
                    />
                    <ConceptDesign />
                  </div>
                  <div className={styles.aiDock}>
                    <HomeHero onToast={showToast} />
                  </div>
                </>
              ) : route === "files" ? (
                <FilesPage
                  files={recentFiles}
                  onOpen={openFile}
                  onToast={showToast}
                  onNewProject={() => setOverlay("newProject")}
                />
              ) : route === "templates" ? (
                <TemplatesPage onToast={showToast} />
              ) : route === "community" ? (
                <CommunityPage onToast={showToast} />
              ) : route === "academy" ? (
                <AcademyPage onToast={showToast} />
              ) : null}
            </div>
          </div>
        </View>

        <View active={route === "scene"} label="scene">
          <SceneEditor title={sceneFile} onBack={() => onRoute("home")} onToast={showToast} />
        </View>

        <View active={route === "design"} label="design">
          <DesignEditor title={designFile} onBack={() => onRoute("home")} onToast={showToast} />
        </View>

        <View active={route === "generate"} label="generate">
          <GeneratePage onBack={() => onRoute("home")} onToast={showToast} />
        </View>

        <View active={route === "arena"} label="arena">
          <ArenaPage onRoute={onRoute} onSearch={openSearch} onToast={showToast} />
        </View>
      </div>

      <input
        ref={importRef}
        type="file"
        accept={importAccept}
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files || [])];
          if (!files.length) return;
          const names = files.map((f) => f.name).join(", ");
          showToast(files.length === 1 ? `Importing ${names}` : `Importing ${files.length} files`);
          e.target.value = "";
        }}
      />

      {overlay === "workspace" ? (
        <WorkspaceMenu onClose={closeOverlay} onToast={showToast} />
      ) : null}
      {overlay === "inbox" ? <InboxPanel onClose={closeOverlay} /> : null}
      {overlay === "newProject" ? (
        <NewProjectModal onClose={closeOverlay} onCreate={createProject} />
      ) : null}
      {overlay === "import" ? (
        <ImportModal
          onClose={closeOverlay}
          onPickFiles={() => {
            closeOverlay();
            importRef.current?.click();
          }}
          onGenerate={() => {
            closeOverlay();
            onRoute("generate");
          }}
          onToast={showToast}
        />
      ) : null}

      {overlay === "search" ? (
        <div className={styles.searchBackdrop} onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeOverlay();
        }}>
          <section ref={searchRef} tabIndex={-1} className={styles.searchDialog} role="dialog" aria-modal="true" aria-label="Search files">
            <div className={styles.searchInputRow}>
              <IconSearch />
              <input
                className={styles.searchInput}
                type="search"
                placeholder="Search files in this workspace"
                aria-label="Search files in this workspace"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              {searchQuery ? (
                <button type="button" className={styles.searchClear} aria-label="Clear search" onClick={() => setSearchQuery("")}>
                  <IconClose />
                </button>
              ) : null}
              <button type="button" className={styles.searchCloseBtn} onClick={() => closeOverlay()}>
                Close search
              </button>
            </div>
            <div className={styles.searchResults}>
              {searchGroups.map((group) => (
                <div key={group.id}>
                  <p className={styles.searchGroup}>{group.label}</p>
                  {group.items.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      className={styles.searchResult}
                      onClick={() => {
                        closeOverlay();
                        openFile(file);
                      }}
                    >
                      <SearchThumb art={file.art} />
                      <span className={styles.searchName}>{file.name}</span>
                      {query ? <span className={styles.searchLoc}>My Files</span> : null}
                    </button>
                  ))}
                </div>
              ))}
              {matches.length === 0 ? (
                <p className={styles.searchEmpty}>No files match “{searchQuery}”.</p>
              ) : null}
            </div>
          </section>
        </div>
      ) : null}

      <div className={`${styles.toast} ${toastOn ? styles.toastShow : ""}`} role="status" aria-live="polite">
        {toast}
      </div>
    </div>
  );
}

