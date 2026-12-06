Feature: app

  The app in app/: it answers every request with the request itself. Replace
  it with your own model, registering each capability here first.

  @APP-01 @build
  Scenario: The app answers every request with the request itself
    Given the model in app/src/App.lex.tex
    When prism-code check has Lean's kernel prove App.answers_with_the_request
    Then the answer to every request is that request, byte for byte
    And prism-code build replays the request hello, answered hello

  @UI-01 @build
  Scenario: Every role Q may start a helper in reads or writes the workspace, and none reaches the network
    Given the model in app/src/HelperRoles.lex.tex
    When prism-code check has Lean's kernel prove HelperRoles.no_helper_reaches_the_network
    Then the explorer, modeller, reviewer and designer each read or write, and agents.start narrows a helper to its role

  @UI-02 @build
  Scenario: The words of Q's desk hold recovery text for each of the twelve refusals the roster, hold, budget and source words give
    Given the model in app/src/AgentDesk.lex.tex
    When prism-code check has Lean's kernel prove AgentDesk.every_refusal_has_its_words
    Then the six roster refusals, the two hold refusals and the three budget refusals each have words a person reads
    And the shell's test q-desk-kernel holds those words to the refusals the agent kernel's words give
