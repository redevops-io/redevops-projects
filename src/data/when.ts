/** The time of day something was last read, for marking numbers that are no longer current. */
export const lastRead = (at: number | null): string => (at ? `last read at ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "read earlier");
