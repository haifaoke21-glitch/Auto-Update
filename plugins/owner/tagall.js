import tagall from "../group/tagall.js";

// The owner directory retains /tagall as an alias, with the same behavior as /all.
export default { ...tagall, command: ["all", "tagall"] };
