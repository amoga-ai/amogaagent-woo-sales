import { Card, CardText, Divider, Field, Fields, type CardElement } from "chat";

type Json = Record<string, unknown>;

// Tool output may arrive as the value itself or wrapped as { value }.
function unwrap(output: unknown): Json {
  if (output && typeof output === "object" && "value" in output) return (output as { value: Json }).value ?? {};
  return (output ?? {}) as Json;
}

function show(value: unknown) {
  return value === undefined || value === null || value === "" ? undefined : String(value);
}

function time(iso: unknown) {
  if (typeof iso !== "string") return undefined;
  return new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
}

function dateTime(iso: unknown) {
  if (typeof iso !== "string") return undefined;
  return `${new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "UTC" })} UTC`;
}

function rows(list: [string, unknown][]) {
  return Fields(
    list
      .filter(([, value]) => show(value) !== undefined)
      .map(([label, value]) => Field({ label, value: show(value)! })),
  );
}

export function flightCard(toolName: string, rawOutput: unknown): CardElement | null {
  const out = unwrap(rawOutput);

  switch (toolName) {
    case "search_flights": {
      const flights = (out.flights as Json[] | undefined) ?? [];
      if (flights.length === 0) return null;
      return Card({
        title: show(out.message) ?? "Flights",
        children: flights.flatMap((f, index) => [
          ...(index > 0 ? [Divider()] : []),
          CardText(
            `*${f.airline} ${f.flightNumber}*   $${f.price}\n${f.from} ${time(f.departure)} → ${f.to} ${time(f.arrival)} UTC · ${f.status}`,
          ),
        ]),
      });
    }
    case "book_flight":
      return Card({
        title: "Booking confirmed",
        children: [
          rows([
            ["Confirmation", out.confirmationNumber],
            ["Flight", out.flightNumber],
            ["Passenger", out.passengerName],
            ["Seat", out.seatNumber],
          ]),
        ],
      });
    case "check_flight_status":
      return Card({
        title: `Flight ${show(out.flightNumber) ?? ""} · ${show(out.status) ?? ""}`,
        children: [
          rows([
            ["Airline", out.airline],
            ["Route", out.from && out.to ? `${out.from} → ${out.to}` : undefined],
            ["Departs", dateTime(out.departure)],
            ["Arrives", dateTime(out.arrival)],
            ["Terminal", out.terminal],
            ["Gate", out.gate],
          ]),
        ],
      });
    case "get_airport_info":
      if (out.error) {
        return Card({ title: "Airport not found", children: [CardText(`${out.error}\n${show(out.suggestion) ?? ""}`)] });
      }
      return Card({
        title: `${show(out.code) ?? ""} · ${show(out.name) ?? ""}`,
        children: [
          rows([
            ["City", out.city],
            ["Time zone", out.timezone],
            ["Terminals", out.terminals],
            ["Average delay", out.averageDelay],
          ]),
        ],
      });
    case "check_baggage_allowance":
      return Card({
        title: `Baggage · ${show(out.airline) ?? ""} ${show(out.class) ?? ""}`,
        children: [
          rows([
            ["Carry-on bags", out.carryOnBags],
            ["Checked bags", out.checkedBags],
            ["Max weight per bag", out.maxWeightPerBag],
            ["Oversize fee", out.oversizeFee],
          ]),
        ],
      });
    default:
      return null;
  }
}

export function approvalCard(toolName: string, rawInput: unknown): CardElement | null {
  if (toolName !== "book_flight") return null;
  const input = unwrap(rawInput);
  const seat = show(input.seatPreference);
  return Card({
    title: "Confirm booking",
    children: [
      rows([
        ["Flight", input.flightNumber],
        ["Passenger", input.passengerName],
        ["Seat", seat ? seat[0].toUpperCase() + seat.slice(1) : "Any"],
        ["Price", input.price !== undefined ? `$${input.price}` : undefined],
      ]),
    ],
  });
}

// Book buttons for a search result (shown under the flights card).
export function flightActions(toolName: string, rawOutput: unknown): { label: string; text: string }[] {
  if (toolName !== "search_flights") return [];
  const flights = (unwrap(rawOutput).flights as Json[] | undefined) ?? [];
  return flights.map((f) => ({ label: `Book ${f.flightNumber}`, text: `Book flight ${f.flightNumber}` }));
}