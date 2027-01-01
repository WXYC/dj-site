import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, screen } from "@testing-library/react";
import Option from "@mui/joy/Option";
import Select from "@mui/joy/Select";
import { renderWithProviders, createTestStore } from "@/tests/helpers";
import { applicationSlice } from "@/lib/features/application/frontend";
import MobileSidebarSync from "@/src/components/experiences/modern/MobileSidebarSync";

let currentPathname = "/dashboard/flowsheet";
vi.mock("next/navigation", () => ({
  usePathname: () => currentPathname,
}));

type MediaListener = (event: MediaQueryListEvent) => void;

function installControllableMatchMedia(initialDesktop: boolean) {
  let isDesktop = initialDesktop;
  const listeners = new Set<MediaListener>();
  const originalMatchMedia = window.matchMedia;

  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: (query: string) => ({
      get matches() {
        return query.includes("min-width") ? isDesktop : false;
      },
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: (_type: string, cb: MediaListener) => {
        listeners.add(cb);
      },
      removeEventListener: (_type: string, cb: MediaListener) => {
        listeners.delete(cb);
      },
      dispatchEvent: () => false,
    }),
  });

  return {
    setDesktop(nextDesktop: boolean) {
      isDesktop = nextDesktop;
      const event = { matches: nextDesktop } as MediaQueryListEvent;
      for (const listener of Array.from(listeners)) {
        listener(event);
      }
    },
    restore() {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        value: originalMatchMedia,
      });
    },
  };
}

function readDomDrawerState() {
  return {
    slideIn: document.documentElement.style.getPropertyValue(
      "--SideNavigation-slideIn"
    ),
    overflow: document.body.style.overflow,
  };
}

describe("MobileSidebarSync", () => {
  beforeEach(() => {
    currentPathname = "/dashboard/flowsheet";
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty("--SideNavigation-slideIn");
  });

  afterEach(() => {
    document.body.style.overflow = "";
    document.documentElement.style.removeProperty("--SideNavigation-slideIn");
  });

  it("drives --SideNavigation-slideIn and body scroll lock from Redux sidebarOpen", () => {
    const store = createTestStore();
    renderWithProviders(<MobileSidebarSync />, { store });

    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });

    act(() => {
      store.dispatch(applicationSlice.actions.toggleSidebar());
    });
    expect(readDomDrawerState()).toEqual({ slideIn: "1", overflow: "hidden" });

    act(() => {
      store.dispatch(applicationSlice.actions.closeSidebar());
    });
    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
  });

  it("slides open on mobile when openPanel sets sidebarOpen without an imperative CSS call", () => {
    const store = createTestStore();
    renderWithProviders(<MobileSidebarSync />, { store });

    act(() => {
      store.dispatch(applicationSlice.actions.openPanel({ type: "settings" }));
    });

    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);
    expect(readDomDrawerState()).toEqual({ slideIn: "1", overflow: "hidden" });
  });

  it("reconciles any stale --SideNavigation-slideIn value against Redux state on mount", () => {
    document.documentElement.style.setProperty("--SideNavigation-slideIn", "1");
    document.body.style.overflow = "hidden";

    const store = createTestStore();
    renderWithProviders(<MobileSidebarSync />, { store });

    expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
  });

  it("clears DOM properties when unmounted while the mobile drawer is open", () => {
    const store = createTestStore();
    const { unmount } = renderWithProviders(<MobileSidebarSync />, { store });

    act(() => {
      store.dispatch(applicationSlice.actions.toggleSidebar());
    });
    expect(readDomDrawerState()).toEqual({ slideIn: "1", overflow: "hidden" });

    unmount();
    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
  });

  it("closes the drawer when the pathname changes", () => {
    const store = createTestStore();
    const { rerender } = renderWithProviders(<MobileSidebarSync />, { store });

    act(() => {
      store.dispatch(applicationSlice.actions.toggleSidebar());
    });
    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

    currentPathname = "/dashboard/catalog";
    rerender(<MobileSidebarSync />);

    expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
  });

  it("closes the drawer on next/link-style active Leftbar taps while yielding to document capture leave guards", () => {
    const store = createTestStore();
    let leaveGuardActive = true;
    const leaveGuardCapture = (event: MouseEvent) => {
      if (!leaveGuardActive) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("click", leaveGuardCapture, true);

    try {
      renderWithProviders(
        <>
          <MobileSidebarSync />
          <div className="FirstSidebar">
            {/* Like next/link, calls e.preventDefault() inside React's bubble onClick even on the current route. */}
            <a
              href="/dashboard/flowsheet"
              onClick={(e) => e.preventDefault()}
              data-testid="active-next-link"
            >
              Flowsheet
            </a>
          </div>
        </>,
        { store }
      );

      act(() => {
        store.dispatch(applicationSlice.actions.toggleSidebar());
      });
      expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

      // When a dirty-form leave guard intercepts on `document` capture, this
      // listener does not run ahead of `useCloseSidebarWhile`.
      fireEvent.click(screen.getByTestId("active-next-link"));
      expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

      leaveGuardActive = false;

      // Modified clicks (Cmd/Ctrl+click to open a new tab) keep the current tab's drawer untouched.
      fireEvent.click(screen.getByTestId("active-next-link"), { metaKey: true });
      expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

      // Unmodified tap on the current route's next/link closes the drawer even
      // though next/link's bubble onClick calls preventDefault().
      fireEvent.click(screen.getByTestId("active-next-link"));
      expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
      expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
    } finally {
      document.removeEventListener("click", leaveGuardCapture, true);
    }
  });

  it("dismisses on Escape when a Joy Select is closed, but lets an open Select or dialog consume Escape first", async () => {
    const store = createTestStore();
    const { user, rerender } = renderWithProviders(
      <>
        <MobileSidebarSync />
        <Select defaultValue="dj" aria-label="Role">
          <Option value="dj">DJ</Option>
          <Option value="md">Music Director</Option>
        </Select>
      </>,
      { store }
    );

    act(() => {
      store.dispatch(applicationSlice.actions.toggleSidebar());
    });

    // Joy Select keeps a hidden [role="listbox"] mounted when closed; verify it
    // is present in the DOM and does NOT block Escape dismissal once open/close tested.
    expect(
      document.querySelector('[role="listbox"]')
    ).toBeInTheDocument();

    // Open the Joy Select listbox: first Escape closes only the Select listbox,
    // leaving the mobile drawer open.
    await user.click(screen.getByRole("combobox", { name: "Role" }));
    expect(screen.getByRole("listbox")).toBeVisible();

    await user.keyboard("{Escape}");
    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);

    // With the Select now closed (keepMounted hidden listbox still in DOM),
    // Escape dismisses the mobile drawer.
    await user.keyboard("{Escape}");
    expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
    expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });

    // A visible dialog also blocks Escape from closing the drawer underneath.
    act(() => {
      store.dispatch(applicationSlice.actions.toggleSidebar());
    });
    rerender(
      <>
        <MobileSidebarSync />
        <div role="dialog">Confirm</div>
      </>
    );

    fireEvent.keyDown(document, { key: "Escape" });
    expect(store.getState().application.rightbar.sidebarOpen).toBe(true);
  });

  it("keeps DOM drawer CSS unset on desktop and resets sidebarOpen across md breakpoint crossings", () => {
    const media = installControllableMatchMedia(true);
    try {
      const store = createTestStore();
      renderWithProviders(<MobileSidebarSync />, { store });

      act(() => {
        store.dispatch(
          applicationSlice.actions.openPanel({ type: "settings" })
        );
      });
      expect(store.getState().application.rightbar.sidebarOpen).toBe(true);
      expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });

      act(() => {
        media.setDesktop(false);
      });
      expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
      expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });

      act(() => {
        store.dispatch(applicationSlice.actions.toggleSidebar());
      });
      expect(readDomDrawerState()).toEqual({
        slideIn: "1",
        overflow: "hidden",
      });

      act(() => {
        media.setDesktop(true);
      });
      expect(store.getState().application.rightbar.sidebarOpen).toBe(false);
      expect(readDomDrawerState()).toEqual({ slideIn: "", overflow: "" });
    } finally {
      media.restore();
    }
  });
});
