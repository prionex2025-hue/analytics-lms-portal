import React from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import EventsPage from "@/pages/Students/EventsPage";

vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({
    isLoading: false,
    isError: false,
    data: {
      items: [
        {
          id: "registered-1",
          title: "Registered Hackathon",
          eventType: "Hackathon",
          isRegistered: true,
          availableSpots: 5,
          registrationLimit: 10,
        },
        {
          id: "workshop-1",
          title: "AI Workshop",
          eventType: "Workshop",
          isRegistered: false,
          availableSpots: 3,
          registrationLimit: 10,
        },
        {
          id: "legacy-1",
          title: "Cultural Fest",
          eventType: "Cultural",
          isRegistered: false,
          availableSpots: null,
          registrationLimit: null,
        },
        {
          id: "cancelled-1",
          title: "Cancelled Symposium",
          eventType: "Symposium",
          isCancelled: true,
          isRegistered: false,
          availableSpots: 10,
          registrationLimit: 10,
        },
      ],
    },
  }),
}));

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

describe("EventsPage", () => {
  it("recognizes backend isRegistered/isCancelled and unlimited spots", () => {
    render(<EventsPage />);

    expect(screen.getAllByText("Registered").length).toBeGreaterThan(0);
    expect(screen.getByText("Cancelled")).toBeTruthy();
    expect(screen.getByText("Unlimited spots")).toBeTruthy();
  });

  it("offers a Workshop category and groups unknown legacy types under Other", async () => {
    const user = userEvent.setup();
    render(<EventsPage />);

    expect(screen.getByRole("radio", { name: /Workshop \(1\)/ })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /Other \(1\)/ })).toBeTruthy();

    await user.click(screen.getByRole("radio", { name: /Workshop \(1\)/ }));
    expect(screen.getByText("AI Workshop")).toBeTruthy();
    expect(screen.queryByText("Registered Hackathon")).toBeNull();
  });
});
