"use client";

import { useConfirmation } from "@/components/confirmation";

import { useState, useRef } from "react";
import type { Day, Member, TeamDetail } from "@/contracts/models";
import { DAILY_LIMIT, FIXED_MEMBERS, VARIABLE_LIMIT } from "@/contracts/roster";
import { clubWarsApi, type MemberInput } from "@/lib/api";
import { Feedback, FetchState, useApi, useMutation } from "./api-state";

export function TeamRoster({ initial }: { initial?: TeamDetail }) {
  const source = useApi(
    clubWarsApi.team.detail(),
    undefined,
    initial ? { data: initial } : undefined,
  );
  return (
    <FetchState {...source} onRetry={source.refresh}>
      {source.data && (
        <TeamRosterEditor
          team={source.data}
          loading={source.loading}
          refresh={source.refresh}
        />
      )}
    </FetchState>
  );
}

export function TeamRosterEditor({
  team,
  loading,
  refresh,
  admin = false,
}: {
  team: TeamDetail;
  loading: boolean;
  refresh: () => Promise<void>;
  admin?: boolean;
}) {
  const confirm = useConfirmation();
  const rosterApi = admin
    ? clubWarsApi.admin.teams.roster(team.id)
    : clubWarsApi.team.roster;
  const constants = useMutation(refresh);
  const variables = useMutation(refresh);
  const details = useMutation(refresh);
  const [day, setDay] = useState<Day>(1);
  const [reuse, setReuse] = useState("");
  const dayDirty = useRef(false);
  const roster = team.rosters.find((row) => row.day === day);
  const disabled =
    constants.pending || variables.pending || details.pending || loading;
  const dayEditDisabled =
    disabled || (!admin && Boolean(roster?.attendanceLocked));
  const memberInput = (form: FormData, name: string): MemberInput => {
    const existingMemberId = String(form.get("existingMemberId") ?? "");
    return existingMemberId
      ? { existingMemberId }
      : { name: String(form.get(name) ?? "") };
  };

  return (
    <>
      {!roster && (
        <p role="alert">
          The selected day roster is unavailable. Reload and retry.
        </p>
      )}
      {roster && (
        <>
          <section>
            <h2>Constant members</h2>
            {!admin &&
            (team.constantsLocked ||
              team.rosters.some((row) => row.attendanceLocked)) ? (
              <>
                <p>Shared across both days. Locked.</p>
                <ul>
                  {roster.constant.map((member) => (
                    <li key={member.id}>{member.name}</li>
                  ))}
                </ul>
              </>
            ) : (
              <form
                key={JSON.stringify(
                  roster.constant.map(({ id, version }) => ({ id, version })),
                )}
                onSubmit={async (event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  if (
                    admin ||
                    (await confirm(
                      "Save and lock these four constant members?",
                    ))
                  )
                    await constants.run(() =>
                      rosterApi.setConstants({
                        version: team.version,
                        members: Array.from(
                          { length: FIXED_MEMBERS },
                          (_, i) => ({
                            name: String(form.get(`constant-${i}`) ?? ""),
                          }),
                        ),
                      }),
                    );
                }}
              >
                <fieldset disabled={disabled}>
                  {Array.from({ length: FIXED_MEMBERS }, (_, i) => (
                    <label key={i}>
                      Constant {i + 1}
                      <input
                        name={`constant-${i}`}
                        defaultValue={roster.constant[i]?.name}
                        required
                        maxLength={120}
                      />
                    </label>
                  ))}
                  <button>Save constants</button>
                </fieldset>
              </form>
            )}
            <Feedback {...constants} />
          </section>
          <section>
            <h2>Day roster</h2>
            <div className="row" aria-label="Choose event day">
              {([1, 2] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={async () => {
                    if (value === day) return;
                    if (
                      dayDirty.current &&
                      !(await confirm(
                        "Discard unsaved variable member changes?",
                      ))
                    )
                      return;
                    dayDirty.current = false;
                    setDay(value);
                    setReuse("");
                    variables.reset();
                  }}
                  aria-pressed={day === value}
                >
                  Day {value}
                </button>
              ))}
            </div>
            <p>
              {roster.count}/{DAILY_LIMIT} members ·{" "}
              {VARIABLE_LIMIT - roster.variable.length} variable slots remaining
              on Day {day}
            </p>
            {roster.attendanceLocked && (
              <p>
                Attendance has begun for this day.{" "}
                {admin
                  ? "Changes preserve the captured attendance roster."
                  : "Ask an administrator for corrections."}
              </p>
            )}
            <ul>
              {roster.constant.map((member) => (
                <li key={member.id}>{member.name} (constant)</li>
              ))}
            </ul>
            {roster.variable.length === 0 && (
              <p>No variable members for this day.</p>
            )}
            {roster.variable.map((member) => (
              <VariableRow
                key={`${day}-${member.id}`}
                member={member}
                disabled={dayEditDisabled}
                onDirty={() => {
                  dayDirty.current = true;
                }}
                replace={async (name) => {
                  if (
                    await variables.run(() =>
                      rosterApi.replaceVariable(member.id, day, {
                        replacement: { name },
                        version: team.version,
                      }),
                    )
                  )
                    dayDirty.current = false;
                }}
                remove={async () => {
                  if (await confirm(`Remove ${member.name} from Day ${day}?`))
                    await variables.run(() =>
                      rosterApi.removeVariable(member.id, day, team.version),
                    );
                }}
              />
            ))}
            <form
              key={`add-${day}`}
              onChange={() => {
                dayDirty.current = true;
              }}
              onSubmit={async (event) => {
                event.preventDefault();
                const target = event.currentTarget;
                const form = new FormData(target);
                if (
                  await variables.run(() =>
                    rosterApi.addVariable({
                      day,
                      member: memberInput(form, "name"),
                      version: team.version,
                    }),
                  )
                ) {
                  target.reset();
                  setReuse("");
                  dayDirty.current = false;
                }
              }}
            >
              <fieldset
                disabled={
                  dayEditDisabled || roster.variable.length >= VARIABLE_LIMIT
                }
              >
                <legend>Add variable member</legend>
                <label>
                  Name{" "}
                  <input
                    name="name"
                    maxLength={120}
                    disabled={!!reuse}
                    required={!reuse}
                  />
                </label>
                <label>
                  Or reuse a member from the other day{" "}
                  <select
                    name="existingMemberId"
                    value={reuse}
                    onChange={(event) => setReuse(event.target.value)}
                  >
                    <option value="">New member</option>
                    {team.rosters
                      .find((row) => row.day !== day)
                      ?.variable.filter(
                        (item) =>
                          !roster.variable.some(
                            (current) => current.id === item.id,
                          ),
                      )
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                </label>
                <button>Add member</button>
              </fieldset>
            </form>
            <Feedback {...variables} />
          </section>
          {admin && (
            <section>
              <h2>Edit member details</h2>
              {[
                ...new Map(
                  team.rosters
                    .flatMap((row) => [...row.constant, ...row.variable])
                    .map((member) => [member.id, member]),
                ).values(),
              ].map((member) => (
                <form
                  className="row"
                  key={`${member.id}-${member.version}`}
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    await details.run(() =>
                      clubWarsApi.admin.teams.updateMember(team.id, member.id, {
                        name: String(form.get("name") ?? ""),
                        version: member.version,
                      }),
                    );
                  }}
                >
                  <label>
                    {member.name}
                    <input
                      name="name"
                      defaultValue={member.name}
                      required
                      maxLength={120}
                    />
                  </label>
                  <button disabled={disabled}>Save name</button>
                </form>
              ))}
              <Feedback {...details} />
            </section>
          )}
          <button
            type="button"
            onClick={async () => {
              if (
                dayDirty.current &&
                !(await confirm(
                  "Reload roster and discard unsaved variable changes?",
                ))
              )
                return;
              dayDirty.current = false;
              void refresh();
            }}
            disabled={loading}
          >
            Reload roster
          </button>
        </>
      )}
    </>
  );
}

function VariableRow({
  member,
  disabled,
  replace,
  remove,
  onDirty,
}: {
  member: Member;
  disabled: boolean;
  replace: (name: string) => Promise<void>;
  remove: () => Promise<void>;
  onDirty: () => void;
}) {
  return (
    <div>
      <p>{member.name}</p>
      <form
        className="row"
        onSubmit={(event) => {
          event.preventDefault();
          void replace(
            String(new FormData(event.currentTarget).get("name")).trim(),
          );
        }}
      >
        <label>
          Replacement for {member.name}
          <input name="name" required maxLength={120} onChange={onDirty} />
        </label>
        <button disabled={disabled}>Replace</button>
        <button type="button" disabled={disabled} onClick={remove}>
          Remove
        </button>
      </form>
    </div>
  );
}
