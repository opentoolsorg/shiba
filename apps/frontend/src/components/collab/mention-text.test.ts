import { describe, expect, it } from "vitest";
import { decodeMentions, encodeMentions, mentionDirectory, type MentionMember, mentionsAsText, splitMentions } from "./mention-text";

const person = (email: string, displayName = email, status: MentionMember["status"] = "active"): MentionMember =>
  ({ actorId: `human:${email}`, actorKind: "human", displayName, userId: email, status });
const employee = (id: string, displayName: string): MentionMember =>
  ({ actorId: `agent:${id}`, actorKind: "agent", displayName, userId: "owner@x.test", status: "active" });

const team = mentionDirectory([
  person("asha@x.test", "Asha"), person("ben@x.test"), employee("cag-1", "Ava"), employee("cag-2", "Ava Smith"), person("gone@x.test", "Gone", "removed"),
]);
const ASHA = "@user:asha@x.test";
const AVA = "@agent:cag-1";
const SMITH = "@agent:cag-2";

describe("names to tokens", () => {
  it.each([
    ["@Ava draft it", `${AVA} draft it`],
    ["@Ava Smith draft it", `${SMITH} draft it`],
    ["hi @asha", `hi ${ASHA}`],
    ["@ben look", "@user:ben@x.test look"],
    ["(@Ava)", `(${AVA})`],
    ["@Ava, @Asha!", `${AVA}, ${ASHA}!`],
    ["first\n@Ava\nlast", `first\n${AVA}\nlast`],
    // The server reads an address up to its last letter, so the word after it needs a space.
    ["@Asha's plan", `${ASHA} 's plan`],
    ["@Ava's plan", `${AVA}'s plan`],
  ])("%j", (typed, sent) => expect(encodeMentions(typed, team)).toBe(sent));

  it.each(["@Avatar", "mail ops@Ava", "ops@ava.test", "see x.test/@Ava", "@Ava.test", "@ava@x.test", "@Ava-led", "@Gone", "@nobody", "a @ b", "@", "install @ava/shared"])(
    "leaves %j alone", (text) => expect(encodeMentions(text, team)).toBe(text));

  it.each([
    ["run `npm i @Ava` then ask @Ava", `run \`npm i @Ava\` then ask ${AVA}`],
    ["``a ` @Ava`` @Ava", `\`\`a \` @Ava\`\` ${AVA}`],
    ["```js\nimport '@Ava'\n\n@Ava\n```\n@Ava", `\`\`\`js\nimport '@Ava'\n\n@Ava\n\`\`\`\n${AVA}`],
    ["> ~~~\n> @Ava", "> ~~~\n> @Ava"],
    // These backticks do not make code.
    ["it`s for @Ava", `it\`s for ${AVA}`],
    ["one ` here\n\n@Ava and ` there", `one \` here\n\n${AVA} and \` there`],
    ["\\`@Ava\\`", `\\\`${AVA}\\\``],
  ])("leaves code alone in %j", (typed, sent) => {
    expect(encodeMentions(typed, team)).toBe(sent);
    expect(decodeMentions(sent, team)).toBe(typed);
  });

  it("keeps a token typed by hand, for a member or not", () => {
    for (const text of [`${AVA} go`, `${ASHA}, look`, "@agent:writer go", "@user:new@x.test hi", `${SMITH}`]) expect(encodeMentions(text, team)).toBe(text);
  });
});

describe("tokens to names", () => {
  it.each([
    [`${AVA} and ${ASHA}, look`, "@Ava and @Asha, look"],
    ["@AGENT:cag-1 hi", "@Ava hi"],
    [`${ASHA} 's plan`, "@Asha's plan"],
    ["@agent:writer @user:new@x.test @user:gone@x.test", "@agent:writer @user:new@x.test @user:gone@x.test"],
  ])("%j", (stored, shown) => expect(decodeMentions(stored, team)).toBe(shown));

  it("gives the same message back after an edit that changes nothing", () => {
    for (const body of [`${AVA} and ${ASHA}, look`, `${ASHA} 's plan`, `${SMITH}: go`, `(${AVA})`, "plain a@b.test text", `x${AVA}`])
      expect(encodeMentions(decodeMentions(body, team), team)).toBe(body);
  });

  it("keeps the token where the name and the next word would read as another member", () => {
    const body = `${AVA} Smith called`;
    expect(decodeMentions(body, team)).toBe(body);
    expect(encodeMentions(decodeMentions(body, team), team)).toBe(body);
  });
});

describe("members who are hard to tell apart", () => {
  const twins = mentionDirectory([
    person("asha@x.test", "Asha"), person("asha@y.test"), employee("cag-aaaa1111", "Ava"), employee("cag-bbbb2222", "Ava"),
    person("eve@x.test", "ben@x.test"), person("mal@x.test", "agent:cag-1"),
  ]);

  it("gives each one its own form, and that form finds the right one", () => {
    expect(twins.targets.map((target) => target.label)).toEqual([
      "Asha (asha@x.test)", "asha (asha@y.test)", "Ava (AI employee 1111)", "Ava (AI employee 2222)", "ben@x.test (eve@x.test)", "agent:cag-1 (mal@x.test)",
    ]);
    for (const { token, label } of twins.targets) {
      expect(encodeMentions(`@${label} hi`, twins)).toBe(`${token} hi`);
      expect(decodeMentions(`${token} hi`, twins)).toBe(`@${label} hi`);
    }
  });

  it("does not guess when only the shared name is typed", () => expect(encodeMentions("@Asha and @Ava", twins)).toBe("@Asha and @Ava"));

  it("does not take the short name for a longer one that the chat knows", () => {
    const sams = mentionDirectory([person("sam@x.test", "Sam"), person("smith@x.test", "Sam Smith", "removed"), person("lee@x.test", "Sam Lee"), person("lee@y.test", "Sam Lee")]);
    for (const text of ["@Sam Smith look", "@Sam Lee look"]) expect(encodeMentions(text, sams)).toBe(text);
    expect(encodeMentions("@Sam Thanks", sams)).toBe("@user:sam@x.test Thanks");
    expect(decodeMentions("@user:sam@x.test Smith called", sams)).toBe("@user:sam@x.test Smith called");
  });

  it("does not let a name make code of the text after it", () => {
    const odd = mentionDirectory([person("tick@x.test", "Ti`ck"), person("tock@x.test", "To`ck")]);
    const body = "@user:tick@x.test @user:tock@x.test go";
    expect(decodeMentions(body, odd)).toBe("@Ti'ck @To'ck go");
    expect(encodeMentions(decodeMentions(body, odd), odd)).toBe(body);
  });

  it("falls back to the token when a name copies the long form of another", () => {
    const copied = mentionDirectory([person("asha@x.test", "Asha"), person("asha@y.test", "Asha"), employee("cag-1", "Asha (asha@x.test"), employee("cag-2", "x (AI employee ag-3)"), employee("cag-3", "x"), employee("cag-4", "x")]);
    expect(new Set(copied.targets.map((target) => target.label.toLowerCase())).size).toBe(copied.targets.length);
  });
});

describe("messages on screen", () => {
  it("splits a message into text and members", () => {
    expect(splitMentions(`Hi ${ASHA}, ask ${AVA} or @agent:old`, team).map((part) => typeof part === "string" ? part : { is: part.address }))
      .toEqual(["Hi ", { is: "asha@x.test" }, ", ask ", { is: "agent:cag-1" }, " or @agent:old"]);
    expect(mentionsAsText(`${AVA} Smith`, team)).toBe("@Ava Smith");
    expect(splitMentions("", team)).toEqual([]);
    expect(splitMentions(`see \`${AVA}\``, team)).toEqual([`see \`${AVA}\``]);
  });
});
