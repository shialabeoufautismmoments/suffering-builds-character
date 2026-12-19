import { syncBookings } from "../lib/cal-bookings.mjs";

export default async () => {
  await syncBookings();
};

export const config = { schedule: "*/5 * * * *" };
